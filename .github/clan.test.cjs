const test = require('node:test');
const assert = require('node:assert/strict');
const {createHmac, randomBytes} = require('node:crypto');
const fs = require('node:fs');
const {PGlite} = require('@electric-sql/pglite');

test('Clan moderation is restricted to the signed-in owner', async t=>{
  const {accountHandler}=await import('../supabase/functions/accounts/handler.mjs');
  const db=new PGlite();
  t.after(()=>db.close());
  await db.exec('create role anon; create role authenticated; create role service_role;');
  const dir='supabase/migrations/';
  for(const file of fs.readdirSync(dir).filter(file=>file.endsWith('.sql')).sort()) {
    await db.exec(fs.readFileSync(dir+file,'utf8'));
  }
  for(const role of ['anon','authenticated']) {
    await db.exec('set role '+role);
    await assert.rejects(db.query("select public.prestige_clan('{}')"),/permission denied/);
  }

  const owner='3EPE-A88B-HUHY-2JP2';
  const roster={[owner]:'Centroscape'};
  const secret='test';
  const admin=randomBytes(32).toString('base64url');
  const hash=createHmac('sha256',secret).update('session:'+admin).digest('hex');
  await db.exec('reset role');
  await db.query('insert into prestige_account.accounts(id,username,verifier) values($1,$2,$3)',
    [owner,roster[owner],'test']);
  await db.query("insert into prestige_account.sessions(hash,id,expires) values($1,$2,now()+interval '1 day')",
    [hash,owner]);
  await db.exec('set role service_role');
  const handler=accountHandler(secret,async q=>{
    const rpc=({
      clan:'prestige_clan',decisions:'prestige_clan',session:'prestige_session',door:'prestige_door'
    })[q.action] || 'prestige_account_request';
    const result=await db.query('select public.'+rpc+'($1::jsonb) as value',[JSON.stringify(q)]);
    return result.rows[0].value;
  },async()=>roster);
  async function call(action,body={},token) {
    // Supplying the public owner ID must never grant the caller authority.
    const headers={'content-type':'application/json','x-prestige-id':owner};
    if(token) headers['x-account-session']=token;
    const response=await handler(new Request('https://example.com/accounts/'+action,{
      method:'POST',headers,body:JSON.stringify(body)
    }));
    return {status:response.status,data:await response.json()};
  }
  async function join(username) {
    const result=await call('register',{username});
    assert.equal(result.status,201);
    return result.data;
  }
  const list={op:'list'};
  const approved=await join('ApprovedPlayer');
  const waiting=await join('WaitingPlayer');
  const ordinary=await join('OrdinaryPlayer');
  roster[approved.id]=approved.username;
  roster[ordinary.id]=ordinary.username;
  const ban={op:'ban',target:approved.id};
  const remove={op:'remove',target:waiting.id};

  await t.test('Unauthenticated calls and forged owner IDs cannot list or change membership',async()=>{
    for(const body of [list,ban,remove]) {
      assert.equal((await call('clan',body)).status,401);
      assert.equal((await call('clan',body,'x'.repeat(43))).status,401);
      assert.equal((await call('clan',{...body,id:owner,moderator:true},ordinary.token)).status,403);
      assert.equal((await call('clan',body,waiting.token)).status,403);
    }
    assert.deepEqual((await call('decisions')).data.decisions,[]);
  });

  await t.test('Only the owner sees the roster, without credentials or self-moderation',async()=>{
    for(const op of ['ban','remove']) {
      const result=await call('clan',{op,target:owner},admin);
      assert.ok([400,403].includes(result.status));
    }
    const result=await call('clan',list,admin);
    assert.equal(result.status,200);
    assert.equal(result.data.members.length,3);
    for(const {id,username} of [approved,waiting,ordinary]) {
      assert.deepEqual(result.data.members.find(m=>m.id===id),
        {id,username,status:roster[id]?'Approved':'Waiting'});
    }
  });

  await t.test('Ban and removal revoke Door access even if the cached roster still approves a player',async()=>{
    for(const [body,player] of [[ban,approved],[remove,waiting]]) {
      assert.equal((await call('door',{op:'read'},player.token)).status,200);
      const result=await call('clan',body,admin);
      assert.equal(result.status,200);
      assert.ok(!result.data.members.some(m=>m.id===player.id));
      assert.equal((await call('door',{op:'read'},player.token)).status,403);
      assert.equal((await call('door',{op:'send',text:'Denied'},player.token)).status,403);
    }
    const members=(await call('clan',list,admin)).data.members;
    assert.deepEqual(members.map(m=>m.id),[ordinary.id]);
    assert.equal((await call('door',{op:'read'},ordinary.token)).status,200);
    const publicView=await call('decisions');
    assert.equal(publicView.status,200);
    assert.deepEqual(publicView.data.decisions.sort((a,b)=>a.id.localeCompare(b.id)),
      [{id:approved.id,state:'BANNED!'},{id:waiting.id,state:'Rejected'}].sort((a,b)=>a.id.localeCompare(b.id)));
    assert.doesNotMatch(JSON.stringify(publicView.data),/ApprovedPlayer|WaitingPlayer|OrdinaryPlayer|Centroscape/);
  });

  await t.test('Only removal allows reapplying with the same username',async()=>{
    for(const username of [approved.username,approved.username.toLowerCase()]) {
      assert.equal((await call('register',{username})).status,403);
    }
    const replacement=await join(waiting.username);
    assert.notEqual(replacement.id,waiting.id);
    const chat=await call('door',{op:'read'},replacement.token);
    assert.equal(chat.status,200);
    assert.equal(chat.data.status,'Waiting');
    assert.equal((await call('door',{op:'read'},waiting.token)).status,403);
    await call('logout',{},admin);
    assert.equal((await call('clan',list,admin)).status,401);
  });
});
