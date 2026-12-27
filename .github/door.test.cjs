const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {PGlite} = require('@electric-sql/pglite');

test('Door verifies sessions, tags and exclusive moderation', async t=>{
  const {accountHandler}=await import('../supabase/functions/accounts/handler.mjs');
  const db=new PGlite();
  t.after(()=>db.close());
  await db.exec('create role anon; create role authenticated; create role service_role;');
  for (const name of ['202612260001_accounts','202612270001_door','202612270002_session']) {
    await db.exec(fs.readFileSync('supabase/migrations/'+name+'.sql','utf8'));
  }
  const owner='3EPE-A88B-HUHY-2JP2';
  const roster={[owner]:'Centroscape'};
  for(const role of ['anon','authenticated']) {
    await db.exec('set role '+role);
    await assert.rejects(db.query("select public.prestige_door('{}')"),/permission denied/);
    await assert.rejects(db.query("select public.prestige_session('{}')"),/permission denied/);
    await assert.rejects(db.query('select * from prestige_account.door_messages'),/permission denied/);
  }
  await db.exec('set role service_role');
  const handler=accountHandler('test',async q=>{
    const rpc=q.action==='door'?'prestige_door':q.action==='session'?'prestige_session':'prestige_account_request';
    return (await db.query('select public.'+rpc+'($1::jsonb) as value',[JSON.stringify(q)])).rows[0].value;
  },async()=>roster);
  const call=(token,body,action='door')=>handler(new Request('https://example.com/'+action,{
    method:'POST',body:JSON.stringify(body),headers:{'x-account-session':token,'x-prestige-id':owner}
  }));
  const join=async username=>(await call('',{username},'register')).json();
  const admin=await join('Centroscape');
  const user=await join('Centroscape');
  const identity=await (await call(user.token,{id:owner},'session')).json();
  assert.equal(identity.id,user.id);
  assert.equal(identity.username,user.username);
  assert.ok(identity.expires>Date.now());
  assert.deepEqual(Object.keys(identity).sort(),['expires','id','username']);
  assert.equal((await call('',{},'session')).status,401);
  const other=await join('Player');
  await db.exec('reset role');
  await db.query('insert into prestige_account.accounts(id,username,verifier) values($1,$2,$3)',[owner,'Centroscape','test']);
  await db.query('update prestige_account.sessions set id=$1 where id=$2',[owner,admin.id]);
  await db.exec('set role service_role');
  const read={op:'read'};
  const send={op:'send',text:'hello',id:owner,status:'Approved',roster};
  assert.equal((await call('',read)).status,401);
  assert.equal((await call('a'.repeat(43),read)).status,401);
  const first=await (await call(user.token,send)).json();
  assert.equal(first.moderator,false);
  assert.equal(first.messages[0].status,'Waiting');
  assert.equal(first.messages[0].id,null);
  assert.equal((await call(user.token,send)).status,429);
  roster[user.id]=user.username;
  const view=await (await call(admin.token,read)).json();
  assert.equal(view.moderator,true);
  assert.equal(view.messages[0].id,user.id);
  assert.equal(view.messages[0].status,'Approved');
  for(const [op,player] of [['reject',user],['ban',other]]) {
    const action={op,target:player.id};
    assert.equal((await call(other.token,action)).status,403);
    assert.equal((await call(admin.token,action)).status,200);
    assert.equal((await call(player.token,read)).status,403);
    assert.equal((await call(player.token,send)).status,403);
    const fresh=await (await call('',{id:player.id,pin:player.pin},'login')).json();
    assert.equal((await call(fresh.token,read)).status,403);
  }
  assert.deepEqual((await (await call(admin.token,read)).json()).messages,[]);
  await call(admin.token,{},'logout');
  assert.equal((await call(admin.token,{},'session')).status,401);
  assert.equal((await call(admin.token,read)).status,401);
});
