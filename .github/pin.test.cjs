const test = require('node:test');
const assert = require('node:assert/strict');
const {once} = require('node:events');
const {openAccounts} = require('../account-server.cjs');

test('Join reserves one session until sign-out for PIN and password logins', async t => {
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
  const password='A test password with spaces!';
  await assert.rejects(second.signInWithPin(signup.id,signup.pin),/already signed in/);
  assert.equal((await original.savedAccount({verify:true})).hasPassword,false);
  await original.createAccountPassword(password,signup.id);
  assert.equal((await original.savedAccount({verify:true})).hasPassword,true);
  await assert.rejects(original.createAccountPassword(password,signup.id),/already/);
  await assert.rejects(second.signInWithPin(signup.id,password),/already signed in/);
  await original.releaseSession(user);
  const login = await second.signInWithPin(signup.id,signup.pin.toUpperCase());
  await second.session('put',login);
  const restored = await second.savedAccount();
  assert.equal(restored.username,user.username);
  assert.equal(restored.id,user.id);
  assert.notEqual(restored.token,user.token);
  assert.equal(restored.description,undefined);
  assert.equal((await original.savedAccount({verify:true})).expired,true);
  const fresh=browser();
  await assert.rejects(fresh.signInWithPin(signup.id,password.toLowerCase()),/Check your Prestige/);
  await second.releaseSession(login);
  const blocked=browser();
  blocked.session=async action=>{if (action==='put') throw Error('Storage blocked');};
  await assert.rejects(blocked.saveLogin(await blocked.signInWithPin(signup.id,password)),/Storage blocked/);
  assert.equal((await fresh.signInWithPin(signup.id,password)).username,'Member1');
  await assert.rejects(fresh.signInWithPin(signup.id,signup.pin),/already signed in/);
});
