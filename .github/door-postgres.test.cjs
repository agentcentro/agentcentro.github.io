const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {PGlite} = require('@electric-sql/pglite');

test('Supabase Door from Join through approval and revocation', async t=>{
  const {doorHandler}=await import('../supabase/functions/door/handler.mjs');
  const db=new PGlite();
  t.after(()=>db.close());
  await db.exec('create role anon; create role authenticated; create role service_role;');
  await db.exec(fs.readFileSync('supabase/migrations/202612260001_door.sql','utf8'));
  const state={roster:{},denied:{}};
  await db.exec('set role anon');
  await assert.rejects(db.query("select public.prestige_door_request('{}')"),/permission denied/);
  await db.exec('set role service_role');
  const handler=doorHandler('test',async q=>{
    const result=await db.query('select public.prestige_door_request($1::jsonb) as value',[JSON.stringify(q)]);
    return result.rows[0].value;
  },async()=>state);
  const call=(action,body,user)=>handler(new Request('https://example.com/functions/v1/door/'+action,{
    method:body===undefined?'GET':'POST',body:typeof body==='string'?body:JSON.stringify(body),
    headers:user?{'x-door-session':user.token,'x-prestige-id':user.id}:{}
  }));
  const join=async username=>{
    const response=await call('register',{username});
    assert.equal(response.status,201);
    return response.json();
  };
  const user=await join('Bob');
  assert.match(user.pin,/^\d[a-z]\d[a-z]$/);
  const other=await (await call('login',{id:user.id,pin:user.pin})).json();
  assert.equal(other.username,'Bob');
  assert.notEqual(other.token,user.token);
  assert.equal(other.pin,undefined);
  const rows=await (await call('general','hi',other)).json();
  assert.equal(rows[0].username,'Bob (pending)');
  assert.equal((await call('general',undefined,user)).status,200);
  assert.equal((await call('general','spam',user)).status,429);
  assert.deepEqual(await (await call('matches',undefined,user)).json(),[]);
  state.roster[user.id]='Bob';
  assert.deepEqual(await (await call('accounts',undefined,user)).json(),['Bob']);
  for (const decision of ['Rejected','BANNED!']) {
    const pending=await join('User'+decision.length);
    state.denied[pending.id]=decision;
    for (const channel of ['general','matches','off-topic','accounts']) {
      assert.equal((await call(channel,undefined,pending)).status,403);
      assert.equal((await call(channel,'hi',pending)).status,channel==='accounts'?405:403);
    }
    delete state.denied[pending.id];
    assert.equal((await call('general',undefined,pending)).status,403);
  }
  await call('logout','',other);
  assert.equal((await call('general',undefined,other)).status,401);
  assert.equal((await call('general',undefined,user)).status,200);
  const pin=user.pin==='1p5x'?'2p5x':'1p5x';
  for(let i=0;i<5;i++) assert.equal((await call('login',{id:user.id,pin})).status,i===4?429:401);
});
