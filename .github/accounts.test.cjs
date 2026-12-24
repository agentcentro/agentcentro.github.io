const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');

test('encrypted receipt, duplicate lock, offline state and roster approval', async () => {
  const storage = new Map();
  let roster = '';
  const context = vm.createContext({
    crypto,TextEncoder,TextDecoder,AbortSignal,navigator:{},location:{hostname:'localhost'},
    localStorage:{
      getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)
    },
    fetch:async()=>new Response(roster,{status:roster === null ? 503 : 200})
  });
  const load = () => vm.runInContext(fs.readFileSync('accounts.js','utf8'),context);
  load();
  const data = {username:'Member1',password:'demo passphrase',description:'Private text',experience:'Average',profile:'test'};
  const results = await Promise.all([context.registerReceipt(data),context.registerReceipt(data)]);
  assert.equal(results.filter(r=>r.created).length,1);
  const id = results[0].id;
  assert.equal(results[1].id,id);
  const stored = JSON.stringify([...storage]);
  for (const value of [data.username,data.password,data.description]) assert(!stored.includes(value));
  assert.equal((await context.pendingReceipt()).pending,true);
  await assert.rejects(context.unlockReceipt(id,'wrong'));
  const unlocked = await context.unlockReceipt(id,data.password);
  assert.equal(unlocked.description,data.description);
  const message = context.applicationMessage(unlocked);
  assert(!message.includes(data.password));
  roster = null;
  assert((await context.pendingReceipt()).offline);
  roster = require('./approve.cjs')('',message.split('\n')[3]);
  assert.equal(await context.isApproved(id,data.username),true);
  assert.equal((await context.pendingReceipt()).pending,false);
  assert.equal((await context.unlockReceipt(id,data.password)).username,data.username);
  assert((await context.registerReceipt(data)).created);
});

test('a new page restores the account until explicit sign-out', async () => {
  const storage = new Map();
  const sessions = new Map();
  const indexedDB = {
    open() {
      const request = {result:{
        close(){},
        transaction(){
          const tx = {objectStore:()=>({
            put(value,key){ sessions.set(key,structuredClone(value)); return {}; },
            get(key){ return {result:structuredClone(sessions.get(key))}; },
            delete(key){ sessions.delete(key); return {}; }
          })};
          queueMicrotask(()=>tx.oncomplete());
          return tx;
        }
      }};
      queueMicrotask(()=>request.onsuccess());
      return request;
    }
  };
  async function page() {
    const elements = {};
    const find = selector => elements[selector] ??= {
      value:'', dataset:{}, textContent:selector === '#sign-in' ? 'Sign In' : '',
      querySelector:find, addEventListener(event,handler){this[event]=handler;},
      focus(){}, reset(){}, removeAttribute(){}, showModal(){this.open=true;},
      close(){this.open=false;this.onclose();}
    };
    const context = vm.createContext({
      crypto,TextEncoder,TextDecoder,AbortSignal,DOMException,indexedDB,navigator:{},
      location:{hostname:'localhost',replace(url){this.href=url;}},window:{addEventListener(){}},
      document:{querySelector:find},fetch:async()=>new Response(''),
      localStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)}
    });
    for (const file of ['accounts.js','login.js']) vm.runInContext(fs.readFileSync(file,'utf8'),context);
    await new Promise(resolve=>setTimeout(resolve,30));
    return {find,context};
  }
  const first = await page();
  const password = 'test password for receipts';
  const {id} = await first.context.registerReceipt({username:'Member1',password});
  for (const file of ['index.html','join.html']) {
    const html = fs.readFileSync(file,'utf8');
    assert.match(html,/href="account.html">Sign In<\/a>/);
    assert.doesNotMatch(html,/<dialog id="account"/);
  }
  vm.runInContext(fs.readFileSync('account.js','utf8'),first.context);
  await first.find('#refresh').onclick();
  assert.equal(first.find('#login').hidden,false);
  first.find('#member-id').value = id;
  first.find('#member-password').value = password;
  await first.find('#login').onsubmit({preventDefault(){}});
  assert.equal(first.find('#details').hidden,false);
  assert.equal(sessions.get('current').key.extractable,false);
  assert.deepEqual(Object.keys(sessions.get('current')),['id','key']);
  const next = await page();
  assert.equal(next.find('#sign-in').textContent,'Account');
  let banned = '';
  let members = '';
  next.context.DOMParser = class {
    parseFromString(html){ return {querySelector:()=>({textContent:html})}; }
  };
  next.context.fetch = async url => new Response(url === 'unauthID.html' ? banned : members);
  vm.runInContext(fs.readFileSync('account.js','utf8'),next.context);
  async function checkStatus(expected) {
    await next.find('#refresh').onclick();
    assert.equal(next.find('#membership').textContent,expected);
    assert.equal(next.find('#membership').dataset.state,expected);
  }
  await checkStatus('Pending');
  members = id + ' | Member1';
  await checkStatus('Accepted');
  banned = '\n  ' + id + '\n';
  await checkStatus('BANNED!');
  next.context.fetch = async () => new Response(null,{status:503});
  await checkStatus('Status unavailable');
  await next.find('#logout').onclick();
  assert.equal(sessions.size,0);
  const after = await page();
  assert.equal(after.find('#sign-in').textContent,'Sign In');
  assert.equal((await after.context.unlockReceipt(id,password)).username,'Member1');
});
