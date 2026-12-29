const test = require('node:test');
const assert = require('node:assert/strict');
const {createHmac,randomBytes} = require('node:crypto');
const fs = require('node:fs');
const {PGlite} = require('@electric-sql/pglite');

test('Existing sessions can approve or block passwordless logins', async t=>{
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
    await assert.rejects(db.query("select public.prestige_verify('{}')"),/permission denied/);
    await assert.rejects(db.query('select * from prestige_account.accounts'),/permission denied/);
  }
  await db.exec('set role service_role');
  const secret='test';

  const handler=accountHandler(secret,async q=>{
    const rpc=({verify:'prestige_verify',session:'prestige_session',redeem:'prestige_redeem',door:'prestige_door'})[q.action] || 'prestige_account_request';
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
  const first=(await call('register',{username:'Alice'})).data;
  const other=(await call('register',{username:'Bob'})).data;
  const {id,token,pin}=first;
  const device=randomBytes(32).toString('hex');
  const start=(deviceId=device)=>call('verify',{op:'start',username:'alice',device:deviceId});
  const poll=(ticket,deviceId=device)=>call('verify',{op:'poll',ticket,device:deviceId});
  const inbox=async user=>(await call('verify',{op:'inbox',id},user.token)).data;
  const answer=(user,request,allow)=>call('verify',{op:'answer',id,request,allow},user.token);
  const valid=async user=>assert.equal((await call('session',{id},user.token)).status,200);
  assert.equal((await call('password',{id,password:'not supported anymore'},token)).status,404);
  assert.equal((await call('login',{id,pin,device})).status,423);
  const challenge=await start();
  assert.equal(challenge.status,200);
  const {ticket,code}=challenge.data;
  assert.equal((await poll(ticket)).status,202);
  assert.equal((await poll(ticket,'f'.repeat(64))).status,410);
  const pending=await inbox(first);
  assert.equal(pending.code,code);
  assert.equal(pending.ticket,undefined);
  assert.equal((await answer(other,pending.request,true)).status,401);
  assert.equal((await answer(first,pending.request,true)).status,200);
  assert.equal((await answer(first,pending.request,false)).status,410);
  const second=(await poll(ticket)).data;
  assert.equal(second.id,id);
  assert.notEqual(second.token,token);
  assert.equal((await poll(ticket)).status,410);
  await valid(first);
  await valid(second);
  const denied=await start();
  const alert=await inbox(second);
  assert.equal(alert.request,(await inbox(first)).request);
  assert.equal((await answer(second,alert.request,false)).status,200);
  assert.equal((await poll(denied.data.ticket)).status,403);
  assert.equal((await start()).status,403);
  assert.equal((await start('e'.repeat(64))).status,200);
  await db.exec('reset role');
  const hours=await db.query('select extract(epoch from (blocked_until-now()))/3600 as hours from prestige_account.login_requests where blocked_until is not null');
  assert.ok(hours.rows[0].hours>71.99 && hours.rows[0].hours<=72);
  await db.exec("update prestige_account.login_requests set blocked_until=now()-interval '1 minute'");
  await db.exec('set role service_role');
  assert.equal((await start()).status,200);
  await call('logout',{id},second.token);
  await valid(first);
  await call('register',{username:'ALICE'});
  assert.equal((await start()).status,409);
});
