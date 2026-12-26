const test = require('node:test');
const assert = require('node:assert/strict');
const {once} = require('node:events');
const {openDoor} = require('../door-server.cjs');

test('Door serves clean URLs and shares only authorized channel history',async t => {
  const members = new Map([['first','Alice'],['second','Bob']]);
  const {server,issue} = openDoor(':memory:',()=>members);
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>server.close());
  const base = 'http://127.0.0.1:' + server.address().port;
  for (const route of ['/door','/door.html','/account?next=door','/door.js','/door.css','/unauthID']) {
    assert.equal((await fetch(base+route)).status,200);
  }
  assert.equal((await fetch(base+'/door-server.cjs')).status,404);
  const login = (id,pin) => fetch(base+'/api/door/login',{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id,pin})
  });
  const first = (await (await login('first',issue('first'))).json()).token;
  const second = (await (await login('second',issue('second'))).json()).token;
  const request = (id,key,body,room='general') => fetch(base+'/api/door/'+room,{
    method:body === undefined ? 'GET':'POST',body,
    headers:{Authorization:'Bearer '+key,'X-Prestige-ID':id}
  });
  assert.throws(()=>issue('unknown'));
  assert.equal((await request('first','first')).status,401);
  assert.equal((await request('second',first,'fake')).status,403);
  assert.equal((await request('first',first,'  ')).status,400);
  assert.equal((await request('first',first,'x'.repeat(1001))).status,400);
  const message = '<b>plain text</b>';
  assert.equal((await request('first',first,message)).status,200);
  assert.equal((await request('first',first,'spam')).status,429);
  const rows = await (await request('second',second)).json();
  assert.equal(rows[0].username,'Alice');
  assert.equal(rows[0].body,message);
  assert.equal(rows[0].id,undefined);
  assert.deepEqual(await (await request('second',second,undefined,'matches')).json(),[]);
  assert.equal((await request('second',second,'hi')).status,200);
  assert.equal((await (await request('first',first)).json())[1].username,'Bob');
  issue('first');
  assert.equal((await request('first',first)).status,401);
  members.delete('second');
  assert.equal((await request('second',second)).status,403);

  const registration = await fetch(base+'/api/door/register',{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'Player3',id:'first'})
  });
  const {id,pin,token} = await registration.json();
  assert.match(id,/^(?:[A-Z0-9]{4}-){3}[A-Z0-9]{4}$/);
  assert.match(pin,/^\d[a-z]\d[a-z]$/);
  assert.equal((await request(id,token)).status,200);
  const pending = await (await request(id,token,'hello')).json();
  assert.equal(pending.at(-1).username,'Player3 (pending)');
  assert.ok((await (await request(id,token,undefined,'accounts')).json()).includes('Player3 (pending)'));
  members.set(id,'Player3');
  assert.equal((await request(id,token)).status,200);
  const other = await (await login(id,pin)).json();
  assert.equal(other.username,'Player3');
  assert.notEqual(other.token,token);
  assert.equal(other.pin,undefined);
  await fetch(base+'/api/door/logout',{method:'POST',headers:{Authorization:'Bearer '+token}});
  assert.equal((await request(id,token)).status,401);
  assert.equal((await request(id,other.token)).status,200);
  const wrong = pin === '1p5x' ? '2p5x' : '1p5x';
  for (let i=0;i<4;i++) assert.equal((await login(id,wrong)).status,401);
  assert.equal((await login(id,wrong)).status,429);
  assert.equal((await login(id,pin)).status,429);
  members.set(id,null);
  assert.equal((await request(id,other.token)).status,403);
  assert.equal((await request(id,other.token,'blocked')).status,403);
  assert.equal((await request(id,other.token,undefined,'accounts')).status,403);
});
test('Join remembers the username and a fresh browser signs in with only ID and PIN', async t => {
  const vm = require('node:vm');
  const fs = require('node:fs');
  const {server} = openDoor(':memory:',()=>new Map());
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>server.close());
  const base = 'http://127.0.0.1:' + server.address().port;
  function browser() {
    const storage = new Map();
    const context = vm.createContext({
      crypto,TextEncoder,TextDecoder,AbortSignal,navigator:{},
      fetch:(url,opts)=>fetch(base+url,opts),
      localStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)}
    });
    vm.runInContext(fs.readFileSync('accounts.js','utf8'),context);
    let current;
    context.session = async (action,user) => {
      if (action === 'put') current = {id:user.id,username:user.username,key:user.sessionKey,token:user.token,expires:user.expires};
      return current;
    };
    return context;
  }
  const original = browser();
  const signup = await original.joinWithPin({username:'Member1',profile:'example',description:'hello',experience:'Average'});
  assert.equal(signup.signedIn,true);
  const user = await original.savedAccount();
  assert.equal(user.username,'Member1');
  assert.equal(user.description,'hello');
  assert.equal(user.pin,undefined);
  assert.equal(user.receiptSecret,undefined);
  assert.equal((await original.joinWithPin({username:'SomeoneElse'})).pending,true);
  const second = browser();
  const login = await second.signInWithPin(signup.id,signup.pin.toUpperCase());
  await second.session('put',login);
  const restored = await second.savedAccount();
  assert.equal(restored.username,user.username);
  assert.equal(restored.id,user.id);
  assert.notEqual(restored.token,user.token);
  assert.equal(restored.description,undefined);
});
test('Older accounts upgrade once with a paired key or verified Roblox profile', async t => {
  const fs = require('node:fs');
  const path = require('node:path');
  const {DatabaseSync} = require('node:sqlite');
  const {createHash} = require('node:crypto');
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'door-test-'));
  const file = path.join(dir,'test.sqlite');
  const db = new DatabaseSync(file);
  db.exec('CREATE TABLE keys (id TEXT PRIMARY KEY, hash TEXT UNIQUE)');
  db.prepare('INSERT INTO keys VALUES (?,?)').run('first',createHash('sha256').update('paired').digest('hex'));
  db.close();
  const members = new Map([['first','Alice'],['second','Bob']]);
  const profile = {id:21,name:'Bob',description:''};
  const {server} = openDoor(file,()=>members,async()=>profile);
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(async()=>{
    await new Promise(resolve=>server.close(resolve));
    fs.unlinkSync(file);
    if (fs.existsSync(file+'.secret')) fs.unlinkSync(file+'.secret');
    fs.rmdirSync(dir);
  });
  const base = 'http://127.0.0.1:' + server.address().port + '/api/door/';
  const post = (data,action='upgrade')=>fetch(base+action,{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)
  });
  assert.equal((await post({id:'unknown',profileId:'21'})).status,403);
  assert.equal((await post({id:'first',legacyKey:'wrong'})).status,400);
  const key = await post({id:'first',legacyKey:'paired'});
  assert.equal(key.status,201);
  assert.match((await key.json()).pin,/^\d[a-z]\d[a-z]$/);
  const id = 'second';
  const start = async()=> (await post({id,profileId:'21'})).json();
  const unverified = await start();
  assert.equal((await post({id,ticket:unverified.ticket})).status,202);
  const other = await start();
  profile.name = 'SomebodyElse';
  profile.description = other.code;
  assert.equal((await post({id,ticket:other.ticket})).status,403);
  profile.name = 'Bob';
  const {code,ticket} = await start();
  profile.description = 'About me ' + code;
  assert.equal((await post({id,ticket:code})).status,410);
  const result = await post({id,ticket});
  assert.equal(result.status,201);
  const {pin,token} = await result.json();
  assert.match(pin,/^\d[a-z]\d[a-z]$/);
  assert.equal((await fetch(base+'general',{headers:{Authorization:'Bearer '+token,'X-Prestige-ID':id}})).status,200);
  assert.equal((await post({id,ticket})).status,409);
  assert.equal((await post({id,pin},'login')).status,200);
});
