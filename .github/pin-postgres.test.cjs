const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {PGlite} = require('@electric-sql/pglite');

test('Supabase PIN signup, login, logout and attempt limit', async t=>{
  const {accountHandler}=await import('../supabase/functions/accounts/handler.mjs');
  const db=new PGlite();
  t.after(()=>db.close());
  await db.exec('create role anon; create role authenticated; create role service_role;');
  await db.exec(fs.readFileSync('supabase/migrations/202612260001_accounts.sql','utf8'));
  await db.exec('set role anon');
  await assert.rejects(db.query("select public.prestige_account_request('{}')"),/permission denied/);
  await db.exec('set role service_role');
  const handler=accountHandler('test',async q=>{
    const result=await db.query('select public.prestige_account_request($1::jsonb) as value',[JSON.stringify(q)]);
    return result.rows[0].value;
  });
  const call=(action,body,user)=>handler(new Request('https://example.com/functions/v1/accounts/'+action,{
    method:body===undefined?'GET':'POST',body:typeof body==='string'?body:JSON.stringify(body),
    headers:user?{'x-account-session':user.token,'x-prestige-id':user.id}:{}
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
  assert.equal(other.receiptSecret,user.receiptSecret);
  assert.notEqual(other.token,user.token);
  await call('logout','',other);
  await db.query('reset role');
  assert.equal((await db.query('select count(*) as n from prestige_account.sessions')).rows[0].n,1);
  await db.exec('set role service_role');
  const pin=user.pin==='1p5x'?'2p5x':'1p5x';
  for(let i=0;i<5;i++) assert.equal((await call('login',{id:user.id,pin})).status,i===4?429:401);
});
