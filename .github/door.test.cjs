const test = require('node:test');
const assert = require('node:assert/strict');
const {createHmac,randomBytes} = require('node:crypto');
const fs = require('node:fs');
const {PGlite} = require('@electric-sql/pglite');

const owner='3EPE-A88B-HUHY-2JP2';

async function setup(t) {
  const {accountHandler}=await import('../supabase/functions/accounts/handler.mjs');
  const db=new PGlite();
  t.after(()=>db.close());
  await db.exec('create role anon; create role authenticated; create role service_role;');
  for (const name of ['202612260001_accounts','202612270001_door','202612270002_session','202612270003_invites']) {
    await db.exec(fs.readFileSync('supabase/migrations/'+name+'.sql','utf8'));
  }
  const roster={[owner]:'Centroscape'};
  await db.exec('set role service_role');
  const handler=accountHandler('test',async q=>{
    const rpc=({door:'prestige_door',session:'prestige_session',redeem:'prestige_redeem'})[q.action] || 'prestige_account_request';
    return (await db.query('select public.'+rpc+'($1::jsonb) as value',[JSON.stringify(q)])).rows[0].value;
  },async()=>roster);
  const call=(token,body,action='door')=>handler(new Request('https://example.com/'+action,{
    method:'POST',body:JSON.stringify(body),headers:{'x-account-session':token,'x-prestige-id':owner}
  }));
  const join=async username=>(await call('',{username},'register')).json();
  return {db,roster,call,join};
}

test('Retired guests cannot read or post with an old session or a fresh PIN login',async t=>{
  const {call,db,join}=await setup(t);
  const response=await call('',{id:owner,username:'Centroscape',moderator:true},'guest');
  assert.equal(response.status,404);
  const player=await join('BeforeMigration');
  const waiting=await join('Pixel_0000');
  await db.exec('reset role');
  await db.query("update prestige_account.accounts set username='Pixel_'||left(id,4) where id=$1",[player.id]);
  await db.exec(fs.readFileSync('supabase/migrations/202612270004_retire_guests.sql','utf8'));
  await db.exec('set role service_role');
  assert.equal((await call(player.token,{op:'read'})).status,403);
  assert.equal((await call(player.token,{op:'send',text:'Hi'})).status,403);
  assert.equal((await call(waiting.token,{op:'send',text:'Hi'})).status,200);
  const restored=await (await call('',{id:player.id,pin:player.pin},'login')).json();
  assert.equal(restored.id,player.id);
  assert.equal((await call(restored.token,{op:'read'})).status,403);
  assert.equal((await call(restored.token,{op:'send',text:'Hi'})).status,403);
});

test('Door verifies sessions, tags and exclusive moderation', async t=>{
  const {db,roster,call,join}=await setup(t);
  for(const role of ['anon','authenticated']) {
    await db.exec('set role '+role);
    await assert.rejects(db.query("select public.prestige_door('{}')"),/permission denied/);
    await assert.rejects(db.query("select public.prestige_session('{}')"),/permission denied/);
    await assert.rejects(db.query('select * from prestige_account.door_messages'),/permission denied/);
  }
  await db.exec('set role service_role');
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

test('Door isolates Meeting-corridor from general and verifies approval for every operation',async t=>{
  const {db,roster,call,join}=await setup(t);
  const admin=await join('Centroscape');
  const waiting=await join('Player');
  const member=await join('Player'); // Same username, independent applications.
  const history=await call(waiting.token,{op:'send',text:'Before topics'});
  assert.equal(history.status,200);
  await db.exec('reset role');
  await db.query('insert into prestige_account.accounts(id,username,verifier) values($1,$2,$3)',[owner,'Centroscape','test']);
  await db.query('update prestige_account.sessions set id=$1 where id=$2',[owner,admin.id]);
  for (const name of ['202612270004_retire_guests','202612270005_passwords','202612280001_clan','202612280002_door_topics']) {
    await db.exec(fs.readFileSync('supabase/migrations/'+name+'.sql','utf8'));
  }
  for (const role of ['anon','authenticated']) {
    await db.exec('set role '+role);
    await assert.rejects(db.query("select public.prestige_door('{}')"),/permission denied/);
    await assert.rejects(db.query('select * from prestige_account.door_messages'),/permission denied/);
  }
  await db.exec('set role service_role');
  const meeting={op:'read',topic:'meeting-corridor'};
  const general={op:'read',topic:'general'};
  const send={...meeting,op:'send',text:'Private'};
  async function checkMessages(player,body,expected) {
    const result=await call(player.token,body);
    assert.equal(result.status,200);
    const data=await result.json();
    assert.equal(data.topic,body.topic || 'general');
    assert.deepEqual(data.messages.map(m=>m.text),expected);
    return data;
  }
  async function locked(player,body) {
    const result=await call(player.token,body);
    assert.equal(result.status,403);
    assert.deepEqual(await result.json(),{code:'approval_required'});
  }
  assert.equal((await call('',meeting)).status,401);
  for (const topic of [null,'','meeting','GENERAL',1,['general'],{}]) {
    assert.equal((await call(admin.token,{...send,topic})).status,400);
  }
  await checkMessages(waiting,{op:'read'},['Before topics']);
  await checkMessages(admin,meeting,[]);
  roster[member.id]='DifferentPlayer';
  await locked(member,meeting);
  roster[member.id]='PLAYER';
  await checkMessages(member,send,['Private']);
  assert.equal((await call(member.token,{...send,topic:'general'})).status,429);
  await checkMessages(waiting,general,['Before topics']);
  await checkMessages(member,{op:'read'},['Before topics']);
  const ban={...meeting,op:'ban',target:member.id};
  for (const action of [meeting,send,ban,{...ban,op:'reject'}]) {
    await locked(waiting,{...action,id:owner,status:'Approved',moderator:true,roster:{[waiting.id]:'Player'}});
  }
  assert.equal((await call(member.token,{...ban,target:waiting.id})).status,403);
  const view=await checkMessages(admin,meeting,['Private']);
  assert.equal(view.messages[0].id,member.id);

  delete roster[member.id];
  await locked(member,meeting);
  await locked(member,send);
  roster[member.id]=member.username;
  await checkMessages(member,meeting,['Private']);
  await checkMessages(admin,ban,[]);
  for (const action of [meeting,general,send]) {
    const result=await call(member.token,action);
    assert.equal(result.status,403);
    assert.equal(await result.json(),null);
  }
  await checkMessages(admin,general,['Before topics']);
});

test('A private invite signs in only its assigned account and issues a usable PIN once',async t=>{
  const {db,call,join}=await setup(t);
  for (const role of ['anon','authenticated']) {
    await db.exec('set role '+role);
    await assert.rejects(db.query("select public.prestige_redeem('{}')"),/permission denied/);
    await assert.rejects(db.query('select * from prestige_account.invites'),/permission denied/);
  }
  await db.exec('set role service_role');
  const player=await join('InvitedPlayer');
  const redeem=body=>call('',body,'redeem');
  const newCode=()=>randomBytes(32).toString('base64url');
  const hash=code=>createHmac('sha256','test').update('invite:'+code).digest('hex');
  async function invite(id,code,expires) {
    await db.exec('reset role');
    await db.query('insert into prestige_account.invites(hash,id,expires) values($1,$2,$3)',
      [hash(code),id,new Date(expires).toISOString()]);
    await db.exec('set role service_role');
  }
  for (const body of [{},{id:player.id},{code:'short'},{code:'!'.repeat(43)}]) {
    assert.equal((await redeem(body)).status,400);
  }
  assert.equal((await redeem({code:newCode()})).status,401);
  const expired=newCode();
  await invite((await join('ExpiredPlayer')).id,expired,Date.now()-60000);
  assert.equal((await redeem({code:expired})).status,401);

  const code=newCode();
  await invite(player.id,code,Date.now()+60000);
  assert.equal((await redeem({code,current:owner})).status,409);
  const response=await redeem({code,current:player.id,id:owner,username:'Centroscape'});
  assert.equal(response.status,200);
  const account=await response.json();
  assert.equal(account.id,player.id);
  assert.equal(account.username,player.username);
  assert.equal(account.receiptSecret,player.receiptSecret);
  assert.match(account.pin,/^(?:\d[a-z]){2}$/);
  assert.match(account.token,/^[\w-]{43}$/);
  assert.ok(account.expires>Date.now());
  assert.equal((await redeem({code})).status,401);
  const view=await call(account.token,{op:'read'});
  assert.equal(view.status,200);
  assert.equal((await view.json()).moderator,false);
  const login=await call('',{id:player.id,pin:account.pin},'login');
  assert.equal(login.status,200);
  assert.equal((await login.json()).id,player.id);
});
