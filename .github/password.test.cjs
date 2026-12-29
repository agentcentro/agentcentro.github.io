const test = require('node:test');
const assert = require('node:assert/strict');
const {createHmac,randomBytes} = require('node:crypto');
const fs = require('node:fs');
const {PGlite} = require('@electric-sql/pglite');

test('Prestige password setup and login through the Edge handler', async t=>{
  const {accountHandler}=await import('../supabase/functions/accounts/handler.mjs');
  const db=new PGlite();
  t.after(()=>db.close());
  await db.exec('create role anon; create role authenticated; create role service_role;');
  const dir='supabase/migrations/';
  for (const file of fs.readdirSync(dir).filter(file=>file.endsWith('.sql')).sort()) {
    await db.exec(fs.readFileSync(dir+file,'utf8'));
  }
  for (const role of ['anon','authenticated']) {
    await db.exec('set role '+role);
    await assert.rejects(db.query("select public.prestige_account_request('{\"action\":\"password\"}')"),/permission denied/);
    await assert.rejects(db.query('select * from prestige_account.accounts'),/permission denied/);
  }
  await db.exec('set role service_role');
  const secret='test';
  const password='A private test phrase 42';
  const handler=accountHandler(secret,async q=>{
    const rpc=({session:'prestige_session',redeem:'prestige_redeem',door:'prestige_door'})[q.action] || 'prestige_account_request';
    const result=await db.query('select public.'+rpc+'($1::jsonb) as value',[JSON.stringify(q)]);
    return result.rows[0].value;
  },async()=>({}));
  async function call(action,body={},token) {
    const headers={'content-type':'application/json'};
    if (token) headers['x-account-session']=token;
    if (body.id) headers['x-prestige-id']=body.id;
    const response=await handler(new Request('https://example.com/accounts/'+action,{
      method:'POST',headers,body:JSON.stringify(body)
    }));
    const text=await response.text();
    assert.doesNotMatch(text,/passwordHash|passwordVerifier|passwordSalt|"password"|"verifier"|"salt"/i);
    if (typeof body.password==='string') assert.ok(!text.includes(body.password));
    return {status:response.status,data:JSON.parse(text)};
  }
  async function join(username) {
    const response=await call('register',{username});
    assert.equal(response.status,201);
    return response.data;
  }
  const session=token=>call('session',{},token);
  const set=(user,value=password)=>call('password',{id:user.id,password:value},user.token);

  await t.test('A public ID, another player’s session and a revoked session cannot create a password',async()=>{
    const player=await join('Target');
    const other=await join('Other');
    const body={id:player.id,password};
    for (const token of [undefined,randomBytes(32).toString('base64url'),other.token]) {
      const response=await call('password',body,token);
      assert.ok([401,403].includes(response.status));
    }
    assert.equal((await session(player.token)).data.hasPassword,false);
    assert.equal((await session(other.token)).data.hasPassword,false);
    await call('logout',{},player.token);
    assert.equal((await set(player)).status,401);
    assert.equal((await call('login',body)).status,401);
  });

  await t.test('Length limits count Unicode characters and allow spaces',async()=>{
    const player=await join('UnicodePlayer');
    for (const value of [null,42,'a'.repeat(13)+'🌲','z'.repeat(129)]) {
      assert.equal((await set(player,value)).status,400);
    }
    const minimum='winter sky 123🌲';
    assert.equal([...minimum].length,15);
    assert.equal((await set(player,minimum)).status,200);
    const maximum='🌲'.repeat(128);
    assert.equal((await set(await join('Maximum'),maximum)).status,200);
  });

  await t.test('Setup preserves the only session and invalidates unused links',async()=>{
    const player=await join('Setup');
    const {id,pin,token}=player;
    const second=await call('login',{id,pin});
    assert.equal(second.status,423);
    const code=randomBytes(32).toString('base64url');
    const hash=createHmac('sha256',secret).update('invite:'+code).digest('hex');
    await db.exec('reset role');
    await db.query("insert into prestige_account.invites values($1,$2,now()+interval '1 day')",[hash,id]);
    await db.exec('set role service_role');
    assert.deepEqual(await set(player),{status:200,data:{hasPassword:true}});
    assert.equal((await session(token)).data.hasPassword,true);
    assert.equal(second.data?.token,undefined);
    assert.equal((await call('redeem',{code})).status,401);
    assert.equal((await set(player,'Another password choice')).status,409);
    assert.equal((await call('login',{id,password:password.toLowerCase()})).status,401);
    assert.equal((await call('login',{id,password})).status,423);
    await call('logout',{},token);
    assert.equal((await session(token)).status,401);
    const login=await call('login',{id,password});
    assert.equal(login.status,200);
    assert.equal(login.data.id,id);
    assert.equal(login.data.receiptSecret,player.receiptSecret);
    assert.equal(login.data.pin,undefined);
    assert.notEqual(login.data.token,token);
    assert.equal((await call('door',{op:'read'},login.data.token)).status,200);
    assert.equal((await call('login',{id,pin})).status,423);
    await call('logout',{},login.data.token);
    assert.equal((await call('login',{id,pin})).status,200);
    await db.exec('reset role');
    const row=(await db.query('select * from prestige_account.accounts where id=$1',[id])).rows[0];
    assert.ok(!JSON.stringify(row).includes(password));
    await db.exec('set role service_role');
  });

  await t.test('Password and PIN failures share the same login cooldown',async()=>{
    const player=await join('RateLimit');
    assert.equal((await set(player)).status,200);
    const {id,pin}=player;
    const wrongPin=pin==='1a2b'?'3c4d':'1a2b';
    for (let i=0;i<5;i++) {
      const body=i%2 ? {id,pin:wrongPin} : {id,password:'Wrong passphrase here'};
      assert.equal((await call('login',body)).status,i===4?429:401);
    }
    assert.equal((await call('login',{id,password})).status,429);
    assert.equal((await call('login',{id,pin})).status,429);
  });
});
