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
    const rpc=({door:'prestige_door',voice:'prestige_voice',clan:'prestige_clan',presence:'prestige_presence',session:'prestige_session',redeem:'prestige_redeem'})[q.action] || 'prestige_account_request';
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

test('Door profiles use the session, isolate room participants and refresh cached avatars',async t=>{
  const {db,roster,call,join}=await setup(t);
  await db.exec('reset role');
  for (const file of fs.readdirSync('supabase/migrations').filter(file=>file.endsWith('.sql') && file>'202612270003_invites.sql').sort()) {
    await db.exec(fs.readFileSync('supabase/migrations/'+file,'utf8'));
  }
  for (const role of ['anon','authenticated']) {
    await db.exec('set role '+role);
    await assert.rejects(db.query('select * from prestige_account.door_profiles'),/permission denied/);
  }
  await db.exec('set role service_role');
  const first=await join('Player');
  const second=await join('Player');
  const reader=await join('Reader');
  roster[first.id]=first.username;
  roster[reader.id]=reader.username;
  const general={op:'read',topic:'general'};
  const meeting={op:'read',topic:'meeting-corridor'};
  const edit={op:'profile',displayName:'Nova',bio:'Hello!',avatar:null};
  const read=async (user,body=general)=>{
    const response=await call(user.token,body);
    assert.equal(response.status,200);
    return response.json();
  };
  assert.equal((await call('',edit)).status,401);
  assert.equal((await call('a'.repeat(43),edit)).status,401);
  assert.equal((await call(second.token,{...meeting,...edit,roster})).status,403);
  const initial=await read(second);
  assert.match(initial.speaker,/^[a-f0-9-]{36}$/);
  assert.equal(initial.profileId,null);
  assert.deepEqual(initial.profiles,{});

  // A blank 128x128 JPEG, independent of browser or image-library availability.
  const prefix='data:image/jpeg;base64,';
  const jpeg=Buffer.from('/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wAARCACAAIADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD8qqKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKAP/2Q==','base64');
  const wrongShape=Buffer.from(jpeg);
  wrongShape.writeUInt16BE(512,jpeg.indexOf(Buffer.from([0xff,0xc0]))+5);
  const avatar=prefix+jpeg.toString('base64');
  const profile={...edit,avatar};
  for (const invalid of [
    {avatar:'javascript:invalid'}, {avatar:'data:image/png;base64,'+jpeg.toString('base64')},
    {avatar:prefix+'bad'}, {avatar:prefix+wrongShape.toString('base64')}, {avatar:avatar.slice(0,-4)},
    {avatar:prefix+Buffer.alloc(32769).toString('base64')},
    {displayName:'x'.repeat(33)}, {displayName:'a\nb'}, {bio:'x'.repeat(161)}, {bio:[]},
    {knownProfiles:['invalid']}, {knownProfiles:Array(62).fill(crypto.randomUUID())}
  ]) {
    assert.equal((await call(first.token,{...edit,...invalid})).status,400);
  }
  assert.equal((await call(first.token,{...general,text:'x'.repeat(4100)})).status,413);
  assert.equal((await call(first.token,{...edit,avatar:'a'.repeat(49999)})).status,413);

  const updated=await read(first,{...profile,displayName:'  Nova  ',id:owner,username:'Centroscape',target:second.id,moderator:true});
  const version=updated.profileId;
  assert.match(version,/^[a-f0-9-]{36}$/);
  assert.notEqual(updated.speaker,version);
  assert.notEqual(updated.speaker,initial.speaker);
  assert.equal(updated.moderator,false);
  assert.equal(updated.username,first.username);
  assert.equal(updated.status,'Approved');
  assert.deepEqual(updated.profiles,{[version]:{displayName:'Nova',bio:'Hello!',avatar}});
  assert.equal((await read(second)).profileId,null);
  assert.deepEqual((await read(reader)).profiles,{});
  assert.deepEqual((await read(reader)).participantProfiles,{[version]:{displayName:'Nova',avatar}});
  const cooldown=await call(first.token,edit);
  assert.equal(cooldown.status,429);
  const {code,retryAfter}=await cooldown.json();
  assert.equal(code,'profile_cooldown');
  assert.ok(retryAfter>0 && retryAfter<=10);

  await read(first,{...meeting,op:'send',text:'Meeting'});
  const room=await read(reader,meeting);
  assert.deepEqual(room.profiles,updated.profiles);
  assert.equal(room.messages[0].profileId,version);
  assert.equal(room.messages[0].speaker,updated.speaker);
  assert.equal(room.messages[0].id,null);
  assert.ok(!JSON.stringify(room).includes(first.id));
  assert.deepEqual((await read(reader,general)).profiles,{});
  const cached=await read(reader,{...meeting,knownProfiles:[version]});
  assert.deepEqual(cached.profiles,{});
  assert.equal(cached.messages[0].profileId,version);

  await db.exec('reset role');
  await db.query("update prestige_account.door_profiles set edited=now()-interval '11 seconds' where player=$1",[first.id]);
  await db.exec('set role service_role');
  const reset=await read(first,{...edit,displayName:'',bio:'',knownProfiles:[version]});
  assert.notEqual(reset.profileId,version);
  assert.equal(reset.speaker,updated.speaker);
  const fresh=await read(reader,{...meeting,knownProfiles:[version]});
  assert.deepEqual(fresh.profiles,{[reset.profileId]:{displayName:'',bio:'',avatar:null}});
  assert.equal(fresh.messages[0].profileId,reset.profileId);
  roster[first.id]=null;
  assert.equal((await call(first.token,edit)).status,403);
  assert.deepEqual((await read(reader,meeting)).profiles,{});
  await call(second.token,{},'logout');
  assert.equal((await call(second.token,edit)).status,401);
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

test('Door accepts rapid chat and pauses only a repeating sender after the third copy',async t=>{
  const {db,roster,call,join}=await setup(t);
  await db.exec('reset role');
  for (const file of fs.readdirSync('supabase/migrations').filter(file=>file.endsWith('.sql') && file>'202612270003_invites.sql').sort()) {
    await db.exec(fs.readFileSync('supabase/migrations/'+file,'utf8'));
  }
  await db.exec('set role service_role');
  const a=await join('First'),b=await join('Second');
  roster[a.id]=a.username;
  const send=(text,topic='general')=>call(a.token,{op:'send',text,topic});
  for (const text of ['one','two','hello team','three','four','HELLO    TEAM','five']) {
    const response=await send(text);
    assert.equal(response.status,200);
    assert.equal((await response.json()).retryAfter,0);
  }
  const third=await send('hello\nteam','meeting-corridor');
  assert.equal(third.status,200);
  assert.equal((await third.json()).retryAfter,10);
  const blocked=await send('different');
  assert.equal(blocked.status,429);
  assert.equal((await blocked.json()).code,'repeat_cooldown');
  assert.equal((await call(b.token,{op:'send',text:'hello team'})).status,200);
  assert.equal((await call(a.token,{op:'read'})).status,200);
  await db.exec('reset role');
  await db.query("update prestige_account.door_messages set sent=sent-interval '11 seconds' where author=$1",[a.id]);
  await db.exec('set role service_role');
  assert.equal((await send('hello team')).status,200);
  assert.equal((await send('different')).status,200);
});

test('Images require valid files and room access without using daily review slots', async t=>{
  const jpeg=Buffer.from('/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wAARCACAAIADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD8qqKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKAP/2Q==','base64');
  const image='data:image/jpeg;base64,'+jpeg.toString('base64');
  const {db,roster,join,call}=await setup(t);
  await db.exec('reset role');
  for (const file of fs.readdirSync('supabase/migrations').filter(f=>f.endsWith('.sql') && f>'202612270003_invites.sql').sort())
    await db.exec(fs.readFileSync('supabase/migrations/'+file,'utf8'));
  await db.exec('set role service_role');
  const a=await join('First'),b=await join('Second');
  const post={op:'send',image,text:'',topic:'meeting-corridor',approved:true};
  const general={...post,topic:'general',status:'Guest'};
  for(const payload of [general,...['hTTps://example.com','WWW.site.net','try discord.gg/test','x.youtu.be','https://localhost','127.0.0.1','site。com'].map(text=>({op:'send',text}))]) {
    const blocked=await call(a.token,payload);
    assert.equal(blocked.status,403);
    assert.equal((await blocked.json()).code,'waiting_text_only');
  }
  assert.equal((await call(a.token,{op:'send',text:'score 1.25'})).status,200);
  await db.exec('reset role');
  await db.query('update prestige_account.accounts set is_guest=true where id=$1',[b.id]);
  await db.exec('set role service_role');
  const shared=await call(b.token,{...general,text:'https://example.org'});
  assert.equal(shared.status,200);
  const guestPhoto=(await shared.json()).messages.at(-1);
  assert.ok(guestPhoto.hasImage);
  assert.equal((await call(b.token,{op:'delete',seq:guestPhoto.seq})).status,200);
  await db.exec('reset role');
  await db.query('update prestige_account.accounts set is_guest=false where id=$1',[b.id]);
  await db.exec('set role service_role');
  assert.equal((await call(a.token,post)).status,403);
  assert.equal((await call(a.token,{...post,image:'https://unsafe.example'})).status,400);
  assert.equal((await call(a.token,{op:'reserve_image'})).status,400);
  roster[a.id]=a.username;
  const sent=await (await call(a.token,post)).json();
  assert.equal(sent.messages.length,1);
  const seq=String(sent.messages[0].seq);
  assert.equal(sent.images[seq],image);
  const read={op:'read',topic:post.topic};
  assert.equal((await call(b.token,read)).status,403);
  assert.deepEqual((await (await call(a.token,{op:'read'})).json()).images,{});
  roster[b.id]=b.username;
  assert.equal((await (await call(b.token,read)).json()).images[seq],image);
  assert.deepEqual((await (await call(b.token,{...read,knownImages:[seq]})).json()).images,{});
  for (let i=2;i<=51;i++) {
    assert.equal((await call(a.token,{...post,text:'Upload '+i})).status,200);
  }
  assert.equal((await call(b.token,post)).status,200);
  await db.exec('reset role');
  assert.equal((await db.query('select count(*)::int as n from prestige_account.door_images')).rows[0].n,52);
  assert.equal((await db.query('select count(*)::int as n from prestige_account.door_checks')).rows[0].n,0);
  await db.exec('set role service_role');
  const gif=Buffer.from('47494638396101000100800000000000ffffff21f904000a0000002c000000000100010000020244010021f904000a0000002c00000000010001000002024c01003b','hex');
  const encode=bytes=>'data:image/gif;base64,'+bytes.toString('base64');
  assert.equal((await call(a.token,{...post,image:encode(gif.subarray(0,-1))})).status,400);
  const padded=Buffer.concat([gif.subarray(0,19),Buffer.from([33,254]),
    Buffer.alloc(256*5000,255),Buffer.from([0]),gif.subarray(19)]);
  for(const bytes of [gif,padded,padded]) {
    const response=await call(b.token,{...post,image:encode(bytes),text:'Animation'});
    assert.equal(response.status,200);
    const result=await response.json();
    assert.ok(result.images[result.messages.at(-1).seq]===encode(bytes));
  }
  const batch=await (await call(a.token,read)).json();
  assert.equal(Object.keys(batch.images).length,1);
  const more=await (await call(a.token,{...read,knownImages:Object.keys(batch.images)})).json();
  assert.ok(Object.values(more.images).includes(encode(padded)));
  assert.ok(Object.values(more.images).includes(encode(gif)));
});

test('Only the owner can mute across rooms or remove other players’ photos and posts',async t=>{
  const {db,roster,call,join}=await setup(t);
  await db.exec('reset role');
  for (const file of fs.readdirSync('supabase/migrations').filter(f=>f.endsWith('.sql') && f>'202612270003_invites.sql').sort())
    await db.exec(fs.readFileSync('supabase/migrations/'+file,'utf8'));
  await db.exec('set role service_role');
  const admin=await join('Centroscape'),other=await join('Centroscape');
  roster[other.id]=other.username;
  await db.exec('reset role');
  await db.query("insert into prestige_account.accounts(id,username,verifier) values($1,'Centroscape','test')",[owner]);
  await db.query('update prestige_account.sessions set id=$1 where id=$2',[owner,admin.id]);
  await db.exec('set role service_role');
  const act=(user,body)=>call(user.token,body);
  const ok=async (user,body)=>{
    const response=await act(user,body);
    assert.equal(response.status,200);
    return response.json();
  };
  const read={op:'read'};
  const self=await ok(admin,{op:'send',text:'welcome'});
  assert.equal(self.isOwner,true);
  assert.equal(self.status,'Approved');
  const result=await ok(other,{op:'send',text:'caption',isOwner:true,isCoOwner:true,id:owner});
  assert.equal(result.isCoOwner,false);
  assert.equal(result.messages[1].isCoOwner,false);
  assert.equal(result.isOwner,false);
  assert.equal(result.messages[0].isOwner,true);
  assert.equal(result.messages[1].isOwner,false);
  const seq=result.messages[1].seq;
  const target=other.id;
  await db.exec('reset role');
  await db.query("insert into prestige_account.door_images values($1,'data:image/jpeg;base64,fixture')",[seq]);
  await db.exec('set role service_role');
  for (const op of ['mute','unmute','delete','delete_image'])
    assert.equal((await act(other,{op,seq:self.messages[0].seq,target,id:owner,moderator:true})).status,403);
  assert.equal((await act(admin,{op:'mute',target:owner})).status,403);
  assert.equal((await act(admin,{op:'delete',seq,topic:'meeting-corridor'})).status,404);
  assert.equal((await act(admin,{op:'delete',seq:-1})).status,400);
  const muted=await ok(admin,{op:'mute',target});
  assert.equal(muted.mutedPlayers[0].id,target);
  const reader=await ok(other,read);
  assert.equal(reader.muted,true);
  assert.deepEqual(reader.mutedPlayers,[]);
  for (const topic of ['general','meeting-corridor']) {
    const blocked=await act(other,{op:'send',text:'no',topic});
    assert.equal(blocked.status,409);
    assert.equal((await blocked.json()).code,'muted');
  }
  const stripped=await ok(admin,{op:'delete_image',seq});
  assert.equal(stripped.messages[1].text,'caption');
  assert.equal(stripped.messages[1].hasImage,false);
  assert.deepEqual(stripped.images,{});
  await ok(admin,{op:'delete',seq});
  const empty=await ok(admin,{op:'delete',seq:result.messages[0].seq});
  assert.deepEqual(empty.messages,[]);
  assert.equal(empty.mutedPlayers.length,1);
  await ok(admin,{op:'unmute',target});
  const back=await ok(other,{op:'send',text:'back'});
  assert.equal(back.muted,false);
  const last=back.messages[0].seq;
  await db.exec('reset role');
  await db.query("insert into prestige_account.door_images values($1,'data:image/jpeg;base64,fixture')",[last]);
  await db.exec('set role service_role');
  await ok(admin,{op:'delete',seq:last});
  await db.exec('reset role');
  assert.equal((await db.query('select * from prestige_account.door_images')).rows.length,0);
  await db.exec('set role anon');
  await assert.rejects(db.query('select * from prestige_account.door_mutes'),/permission denied/);
  await db.exec('reset role');
  const coId='K22A-5T26-P5VJ-D9EE';
  const co=await join('MasonisaBigPro5');
  await db.query("insert into prestige_account.accounts(id,username,verifier) values($1,'MasonisaBigPro5','test')",[coId]);
  await db.query('update prestige_account.sessions set id=$1 where id=$2',[coId,co.id]);
  await db.exec('set role service_role');
  roster[coId]='MasonisaBigPro5';
  const view=await ok(co,{op:'send',text:'hi'});
  assert.equal(view.isCoOwner,true);
  assert.equal(view.isOwner,false);
  assert.equal(view.moderator,false);
  assert.equal(view.status,'Approved');
  const visible=(await ok(other,read)).messages.at(-1);
  assert.equal(visible.isCoOwner,true);
  assert.equal(visible.id,null);
  const foreign=(await ok(admin,{op:'send',text:'Owner post'})).messages.at(-1);
  for (const op of ['mute','unmute','delete','delete_image','ban','reject'])
    assert.equal((await act(co,{op,seq:foreign.seq,target})).status,403);
  await ok(co,{op:'delete',seq:visible.seq});
});

test('Door reactions belong to the authenticated player and disappear on deletion',async t=>{
  const {db,roster,join,call}=await setup(t);
  await db.exec('reset role');
  for (const file of fs.readdirSync('supabase/migrations').filter(f=>f.endsWith('.sql') && f>'202612270003_invites.sql').sort())
    await db.exec(fs.readFileSync('supabase/migrations/'+file,'utf8'));
  await db.exec('set role service_role');
  const a=await join('Twin'),b=await join('Twin'),c=await join('Reader');
  const ok=async(user,body)=>{
    const response=await call(user.token,body);
    assert.equal(response.status,200);
    return (await response.json()).messages;
  };
  const [post]=await ok(a,{op:'send',text:'hello'});
  assert.equal(post.mine,true);
  const seq=post.seq;
  const react={op:'react',seq,emoji:'❤️',active:true};
  for (const bad of [{emoji:'hi'},{emoji:'👍👍'},{active:1},{seq:0}])
    assert.equal((await call(b.token,{...react,...bad})).status,400);
  assert.equal((await call(b.token,{...react,topic:'meeting-corridor'})).status,403);
  roster[b.id]=b.username;
  assert.equal((await call(b.token,{...react,topic:'meeting-corridor'})).status,404);
  for (const op of ['delete','delete_image'])
    assert.equal((await call(b.token,{op,seq,mine:true,id:a.id})).status,403);
  const [view]=await ok(b,react);
  assert.equal(view.mine,false);
  assert.deepEqual(view.reactions,[{emoji:'❤',count:1,mine:true}]);
  assert.equal((await ok(b,{...react,emoji:'❤'}))[0].reactions[0].count,1);
  await ok(c,react);
  assert.deepEqual((await ok(a,{op:'read'}))[0].reactions,[{emoji:'❤',count:2,mine:false}]);
  assert.deepEqual((await ok(b,{...react,active:false,id:c.id}))[0].reactions,[{emoji:'❤',count:1,mine:false}]);
  await db.exec('reset role');
  await db.query('insert into prestige_account.door_mutes(player) values($1)',[b.id]);
  await db.query("insert into prestige_account.door_images values($1,'data:image/jpeg;base64,fixture')",[seq]);
  await db.exec('set role service_role');
  assert.equal((await call(b.token,react)).status,409);
  assert.equal((await ok(a,{op:'delete_image',seq}))[0].hasImage,false);
  assert.deepEqual(await ok(a,{op:'delete',seq}),[]);
  assert.equal((await call(c.token,react)).status,404);
  await db.exec('reset role');
  assert.equal((await db.query('select * from prestige_account.door_reactions')).rows.length,0);
  await db.exec('set role anon');
  await assert.rejects(db.query('select * from prestige_account.door_reactions'),/permission denied/);
});

test('General includes silent accounts and keeps them listed after presence expires',async t=>{
  const {db,roster,join,call}=await setup(t);
  await db.exec('reset role');
  for (const file of fs.readdirSync('supabase/migrations').filter(f=>f.endsWith('.sql') && f>'202612270003_invites.sql').sort())
    await db.exec(fs.readFileSync('supabase/migrations/'+file,'utf8'));
  await db.exec('set role service_role');
  const a=await join('Twin'),b=await join('Twin'),c=await join('Reader');
  const pulse=user=>call(user.token,{id:b.id},'presence');
  const read=async()=> (await call(c.token,{op:'read'})).json();
  assert.equal((await call('',{},'presence')).status,401);
  assert.equal((await call('a'.repeat(43),{},'presence')).status,401);
  const posted=await (await call(a.token,{op:'send',text:'hello'})).json();
  assert.deepEqual((await read()).online,[]);
  assert.equal((await pulse(a)).status,200);
  assert.deepEqual((await read()).online,[posted.speaker]);
  roster[b.id]=b.username;
  const privateView=await (await call(b.token,{op:'read',topic:'meeting-corridor'})).json();
  assert.deepEqual(privateView.participants.map(p=>p.speaker),[privateView.speaker]);
  assert.equal((await read()).participants.length,3);
  assert.equal((await pulse(b)).status,200);
  assert.deepEqual((await read()).online.sort(),[posted.speaker,privateView.speaker].sort());
  await call(b.token,{},'logout');
  assert.equal((await read()).participants.length,3);
  await db.exec('reset role');
  await db.query("update prestige_account.sessions set active_until=now()-interval '1 second' where id=$1",[a.id]);
  await db.exec('set role service_role');
  assert.deepEqual((await read()).online,[]);
  await pulse(a);
  assert.deepEqual((await read()).online,[posted.speaker]);
  await call(a.token,{},'logout');
  assert.deepEqual((await read()).online,[]);
  assert.equal((await pulse(a)).status,401);
  await db.exec('set role anon');
  await assert.rejects(db.query("select public.prestige_presence('{}')"),/permission denied/);
});

test('Historical single-session migration blocks PIN and invite recovery until logout or expiry',async t=>{
  const {db,join,call}=await setup(t);
  await db.exec('reset role');
  for (const file of fs.readdirSync('supabase/migrations').filter(f=>f.endsWith('.sql') && f>'202612270003_invites.sql' && f<'202612280012').sort())
    await db.exec(fs.readFileSync('supabase/migrations/'+file,'utf8'));
  const p=await join('FirstBrowser'), id=p.id;
  const check=async token=>(await call(token,{},'session')).status;
  const login=()=>call('',{id,pin:p.pin},'login');
  await db.query("update prestige_account.sessions set expires=now()+interval '1 day' where id=$1",[id]);
  const other=await (await login()).json();
  await db.query("insert into prestige_account.sessions(hash,id,expires) values('stale',$1,now()-interval '1 day')",[id]);
  await db.exec(fs.readFileSync('supabase/migrations/202612280012_single_session.sql','utf8'));
  await db.exec('set role service_role');
  assert.equal(await check(p.token),200);
  assert.equal(await check(other.token),401);
  assert.equal((await login()).status,423);
  const password='Only one browser at a time';
  assert.equal((await call(p.token,{id,password},'password')).status,404);
  assert.equal((await call('',{id,password},'login')).status,400);
  assert.equal((await call('',{id,password:password+'!'},'login')).status,400);
  const code=randomBytes(32).toString('base64url');
  await db.exec('reset role');
  await db.query("insert into prestige_account.invites(hash,id,expires) values($1,$2,now()+interval '1 hour')",[createHmac('sha256','test').update('invite:'+code).digest('hex'),id]);
  await db.exec('set role service_role');
  assert.equal((await call('',{code},'redeem')).status,423);
  assert.equal((await call(p.token,{op:'read'})).status,200);
  await call(p.token,{},'logout');
  const attempts=await Promise.all([login(),login()]);
  assert.deepEqual(attempts.map(r=>r.status).sort(),[200,423]);
  const current=await attempts.find(r=>r.ok).json();
  await db.exec('reset role');
  await db.query("update prestige_account.sessions set expires=now()-interval '1 second' where id=$1",[id]);
  await db.exec('set role service_role');
  assert.equal((await login()).status,200);
  assert.equal(await check(current.token),401);
  const fresh=await join('AutoLogin');
  assert.equal(await check(fresh.token),200);
  assert.equal((await call('',{id:fresh.id,pin:fresh.pin},'login')).status,423);
});

test('Only Owner can assign and restore signed-in Guests, even with a roster approval',async t=>{
  const {db,roster,join,call}=await setup(t);
  await db.exec('reset role');
  const hanah='ZV5V-WFSC-V2MD-9T4N';
  for (const file of fs.readdirSync('supabase/migrations').filter(f=>f.endsWith('.sql') && f>'202612270003_invites.sql').sort()) {
    if (file.endsWith('_special_roles.sql'))
      await db.query("insert into prestige_account.accounts(id,username,verifier,is_guest) values($1,'Hanahxstreams','test',true)",[hanah]);
    await db.exec(fs.readFileSync('supabase/migrations/'+file,'utf8'));
  }
  assert.deepEqual((await db.query('select special_role,is_guest from prestige_account.accounts where id=$1',[hanah])).rows,
    [{special_role:'hanah',is_guest:false}]);
  const visitor=await join('TempVisitor');
  await db.query('update prestige_account.sessions set id=$1 where id=$2',[hanah,visitor.id]);
  const meeting={op:'read',topic:'meeting-corridor'};
  await db.exec('update prestige_account.door_settings set voice_enabled=true');
  const voiceJoin=()=>call(visitor.token,{op:'join'},'voice');
  const joined=await voiceJoin();
  assert.equal(joined.status,200);
  const voiceCall=(await joined.json()).call;
  const view=await (await call(visitor.token,{op:'read'})).json();
  assert.deepEqual(view.specialRoles[view.speaker],{label:'Mother',icon:'heart',section:'hanah',voiceFromGeneral:true});
  assert.equal(view.status,'Approved');
  assert.equal((await call(visitor.token,{...meeting,op:'send',text:'hi'})).status,403);
  roster[hanah]='Hanahxstreams';
  assert.equal((await call(visitor.token,meeting)).status,403);
  assert.equal((await call(visitor.token,{op:'poll',call:voiceCall,muted:false},'voice')).status,200);
  assert.equal((await call(visitor.token,{op:'leave',call:voiceCall},'voice')).status,200);
  roster[hanah]=null;
  assert.equal((await call(visitor.token,meeting)).status,403);
  assert.equal((await voiceJoin()).status,403);
  delete roster[hanah];
  await db.query('update prestige_account.accounts set special_role=null where id=$1',[hanah]);
  assert.equal((await call(visitor.token,meeting)).status,403);
  assert.equal((await voiceJoin()).status,403);
  roster[hanah]='Hanahxstreams';
  assert.equal((await call(visitor.token,meeting)).status,200);
  const admin=await join('Admin'), p=await join('Visitor');
  await db.query("insert into prestige_account.accounts(id,username,verifier) values($1,'Centroscape','test')",[owner]);
  await db.query('update prestige_account.sessions set id=$1 where id=$2',[owner,admin.id]);
  await db.exec('set role service_role');
  const change=(op,route='door',user=admin,target=p.id)=>call(user.token,{op,target},route);
  for (const route of ['clan','door']) {
    assert.equal((await change('guest',route,p)).status,403);
    assert.equal((await change('guest',route,admin,owner)).status,403);
  }
  assert.equal((await change('guest','clan')).status,200);
  const status=async()=> (await (await call(p.token,{op:'read'})).json()).status;
  assert.equal(await status(),'Guest');
  assert.equal((await (await call(p.token,{},'session')).json()).isGuest,true);
  assert.equal((await change('restore')).status,200);
  assert.equal(await status(),'Waiting');
  roster[p.id]=p.username;
  assert.equal((await change('guest')).status,200);
  assert.equal((await change('restore','door',p)).status,403);
  const sent=await (await call(p.token,{op:'send',text:'hello'})).json();
  assert.equal(sent.messages[0].status,'Guest');
  const assign=(role,user=admin)=>call(user.token,{op:'role',target:p.id,role},'clan');
  assert.equal((await assign({name:'hanah'},p)).status,403);
  assert.equal((await assign({name:'hanah'})).status,200);
  const tagged=await (await call(p.token,{op:'read'})).json();
  assert.deepEqual(tagged.specialRoles[tagged.messages[0].speaker],{label:'Mother',icon:'heart'});
  assert.equal(tagged.status,'Guest');
  assert.equal(tagged.moderator,false);
  const custom={name:'friend',label:'Friend',icon:'star'};
  const changed=await (await assign(custom)).json();
  assert.equal(changed.members.find(m=>m.id===p.id).specialRole,'friend');
  assert.ok(changed.roles.some(r=>r.name==='friend'));
  assert.equal((await assign(custom)).status,409);
  assert.equal((await assign({name:'bad',label:'Guest',icon:'invalid'})).status,400);
  assert.equal((await assign(null)).status,200);
  assert.equal((await (await call(p.token,{op:'read'})).json()).specialRoles[sent.speaker],undefined);
  assert.equal(sent.moderator,false);
  for (const op of ['read','send'])
    assert.equal((await call(p.token,{op,topic:'meeting-corridor',text:'hello'})).status,403);
  assert.equal((await change('restore','clan')).status,200);
  assert.equal(await status(),'Approved');
  assert.equal((await assign({name:'hanah'})).status,200);
  assert.equal((await call(p.token,meeting)).status,403);
  assert.equal((await call(p.token,{op:'join'},'voice')).status,403);
  const room=await (await call(admin.token,meeting)).json();
  assert.ok(!room.participants.some(u=>u.speaker===sent.speaker));
  assert.equal((await assign(null)).status,200);
  assert.equal((await call(p.token,meeting)).status,200);
  assert.equal((await change('ban')).status,200);
  assert.equal((await change('guest','clan')).status,404);
  assert.equal((await call(p.token,{op:'read'})).status,403);
});

test('Voice requires meeting access on every exchange and only delivers addressed audio signals',async t=>{
  const {db,roster,join,call}=await setup(t);
  await db.exec('reset role');
  for (const file of fs.readdirSync('supabase/migrations').filter(f=>f.endsWith('.sql') && f>'202612270003_invites.sql').sort())
    await db.exec(fs.readFileSync('supabase/migrations/'+file,'utf8'));
  const a=await join('Alice'),b=await join('Bob'),c=await join('Chris'),guest=await join('Visitor');
  for(const user of [a,b,c,guest]) roster[user.id]=user.username;
  await db.query('update prestige_account.accounts set is_guest=true where id=$1',[guest.id]);
  await db.exec('set role service_role');
  const toggle=(user,enabled)=>call(user.token,{op:'set_voice',enabled,isOwner:true});
  assert.equal((await call(a.token,{op:'join',voiceEnabled:true},'voice')).status,403);
  assert.equal((await toggle(a,true)).status,403);
  assert.equal((await toggle(a,'true')).status,400);
  await db.exec('reset role');
  const admin=await join('Administrator');
  await db.query("insert into prestige_account.accounts(id,username,verifier) values($1,'Centroscape','test')",[owner]);
  await db.query('update prestige_account.sessions set id=$1 where id=$2',[owner,admin.id]);
  await db.exec('set role service_role');
  assert.equal((await (await toggle(admin,true)).json()).voiceEnabled,true);
  assert.equal((await (await call(a.token,{op:'read'})).json()).voiceEnabled,true);
  const voice=(user,op,body={})=>call(user.token,{op,...body},'voice');
  const ok=async (user,op,body)=>{
    const response=await voice(user,op,body);
    assert.equal(response.status,200);
    return response.json();
  };
  assert.equal((await voice(guest,'join',{roster})).status,403);
  for(const user of [a,b,c]) user.call=(await ok(user,'join')).call;
  assert.equal((await voice(a,'join')).status,409);
  const [first,second]=a.call<b.call ? [a,b] : [b,a];
  const poll=user=>ok(user,'poll',{call:user.call,muted:false});
  assert.equal((await voice(a,'poll',{call:b.call,muted:false})).status,410);
  const signal={call:first.call,to:second.call,description:{type:'offer',sdp:'v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n'}};
  await ok(first,'signal',signal);
  assert.deepEqual((await poll(second)).peers.find(p=>p.call===first.call).description,signal.description);
  const other=await poll(c);
  assert.ok(other.peers.every(p=>!p.description && !p.id));
  await ok(second,'signal',{call:second.call,to:first.call,description:{...signal.description,type:'answer'}});
  assert.equal((await poll(first)).peers.find(p=>p.call===second.call).description.type,'answer');
  assert.equal((await voice(a,'signal',{...signal,description:{type:'offer',sdp:'v=0\r\nm=video 9\r\n'}})).status,400);
  roster[b.id]=null;
  assert.equal((await voice(b,'poll',{call:b.call,muted:false})).status,403);
  assert.equal((await poll(a)).peers.length,1);
  await ok(c,'leave',{call:c.call});
  assert.deepEqual((await poll(a)).peers,[]);
  assert.equal((await (await toggle(admin,false)).json()).voiceEnabled,false);
  assert.equal((await voice(a,'poll',{call:a.call,muted:false})).status,403);
  assert.equal((await (await call(a.token,{op:'read'})).json()).voiceEnabled,false);
  await db.exec('reset role');
  assert.equal((await db.query('select * from prestige_account.voice_calls')).rows.length,0);
  await db.exec('reset role');
  assert.equal((await db.query('select * from prestige_account.voice_signals')).rows.length,0);
  await db.exec('set role anon');
  await assert.rejects(db.query("select public.prestige_voice('{}')"),/permission denied/);
});
