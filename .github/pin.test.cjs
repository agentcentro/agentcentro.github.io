const test = require('node:test');
const assert = require('node:assert/strict');
const {once} = require('node:events');
const {openAccounts} = require('../account-server.cjs');

test('Join and session approval keep both browsers signed in', async t => {
  const vm = require('node:vm');
  const fs = require('node:fs');
  const {server} = openAccounts(':memory:',()=>new Map());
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
  await assert.rejects(second.signInWithPin(signup.id,signup.pin),/Verify/);
  const req=await second.verifyRequest({op:'start',username:'Member1'});
  const inbox=await original.verifyRequest({op:'inbox'},user);
  assert.equal(inbox.code,req.code);
  await original.verifyRequest({op:'answer',request:inbox.request,allow:true},user);
  const login=await second.verifyRequest({op:'poll',ticket:req.ticket});
  await second.saveLogin(await second.accountSession(login));
  assert.equal((await second.savedAccount({verify:true})).username,user.username);
  assert.equal((await original.savedAccount({verify:true})).token,user.token);
  const third=browser();
  await third.verifyRequest({op:'start',username:user.username});
  const next=await second.verifyRequest({op:'inbox'},login);
  await second.verifyRequest({op:'answer',request:next.request,allow:false},login);
  await assert.rejects(third.verifyRequest({op:'start',username:user.username}),/three days/);
  await second.releaseSession(login);
  assert.equal((await original.savedAccount({verify:true})).token,user.token);
  await original.releaseSession(user);
  assert.equal((await second.signInWithPin(user.id,signup.pin)).username,user.username);
});
