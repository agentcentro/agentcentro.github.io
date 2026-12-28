const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const reject = require('./reject.cjs');
test('account and Join use the rejection even when one live copy is stale', async () => {
  const id = 'ABCD-2345-EFGH-6789';
  for (const stale of ['raw','site']) {
    const storage = new Map([['prestige.pending.v1',id]]);
    const context = vm.createContext({
      TextEncoder,AbortSignal,DOMParser:IdParser,location:{hostname:'prestigeclan.com'},
      localStorage:{getItem:k=>storage.get(k),removeItem:k=>storage.delete(k)},
      fetch:async url => {
        if (url.endsWith('/decisions')) return Response.json({decisions:[]});
        const source = url.startsWith('https:') ? 'raw' : 'site';
        return new Response(url.includes('decisions.txt') && source !== stale ? id + ' | Rejected' : '');
      }
    });
    vm.runInContext(fs.readFileSync('accounts.js','utf8'),context);
    assert.equal(await context.membershipStatus({id}),'Rejected');
    assert.equal((await context.pendingReceipt()).pending,false);
    assert.equal(storage.size,0);
  }
});
class IdParser {
  parseFromString(html){ return {querySelector:()=>({textContent:html})}; }
}

test('Live clan removals override a stale approval on Account and Clan IDs',async ()=>{
  const removed = 'ABCD-2345-EFGH-6789';
  const banned = 'WXYZ-2345-EFGH-6789';
  const keep = 'JKMN-2345-EFGH-6789 | Member';
  const roster = [removed+' | Former',banned+' | Blocked',keep].join('\n');
  const source = {};
  let offline = false;
  const context = vm.createContext({
    TextEncoder,AbortSignal,DOMParser:IdParser,location:{hostname:'prestigeclan.com'},
    document:{
      querySelector:key=>key==='#ids'?source:{},createElement:()=>({}),body:{append(){}}
    },
    fetch:async url=>{
      if (url.endsWith('/decisions')) return offline ? new Response('',{status:503}) :
        Response.json({decisions:[{id:removed,state:'Rejected'},{id:banned,state:'BANNED!'}]});
      return new Response(url.includes('members.txt') ? roster : '');
    }
  });
  vm.runInContext(fs.readFileSync('accounts.js','utf8'),context);
  await vm.runInContext(fs.readFileSync('clan-roster.js','utf8'),context);
  assert.equal(source.textContent,keep);
  assert.equal(await context.membershipStatus({id:removed}),'Rejected');
  assert.equal(await context.membershipStatus({id:banned}),'BANNED!');
  offline = true;
  await context.showClanRoster();
  assert.equal(source.textContent,'');
  await assert.rejects(context.membershipStatus({id:removed}),/unavailable/);
});

test('encrypted receipt, duplicate lock, offline state and roster approval', async () => {
  const storage = new Map();
  let roster = '';
  const context = vm.createContext({
    crypto,TextEncoder,TextDecoder,AbortSignal,DOMParser:IdParser,navigator:{},location:{hostname:'localhost'},
    localStorage:{
      getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)
    },
    fetch:async url=>new Response(url === 'members.txt' ? roster : '',{status:roster === null ? 503 : 200})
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
      location:{hostname:'localhost',replace(url){this.href=url;}},window:{addEventListener(){},setInterval(fn){this.tick=fn;}},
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
    assert.match(html,/href="\/account">Sign In<\/a>/);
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
  let decisions = '';
  next.context.DOMParser = IdParser;
  next.context.fetch = async url => new Response(url === '/unauthID' ? banned : url === 'decisions.txt' ? decisions : members);
  vm.runInContext(fs.readFileSync('account.js','utf8'),next.context);
  async function checkStatus(expected) {
    await next.find('#refresh').onclick();
    assert.equal(next.find('#membership').textContent,expected);
    assert.equal(next.find('#membership').dataset.state,expected);
  }
  await checkStatus('Pending');
  decisions = reject('', '', id, 'ban');
  await next.context.window.tick();
  assert.equal(next.find('#membership').textContent,'BANNED!');
  await checkStatus('BANNED!');
  assert.equal((await next.context.pendingReceipt()).banned,true);
  assert.equal(next.find('#reapply').hidden,true);
  decisions = reject('', '', id, 'reject');
  await checkStatus('Rejected');
  assert.equal(next.find('#reapply').hidden,false);
  assert.equal((await next.context.pendingReceipt()).pending,false);
  decisions = '';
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

test('review accepts ID or email line, excludes usernames, and prevents conflicting decisions', () => {
  const id = 'ABCD-2345-EFGH-6789';
  const line = id + ' | Member1';
  const approve = require('./approve.cjs');
  for (const action of ['reject','ban']) {
    const decisions = reject('', '# decisions', line, action);
    assert.equal(decisions,reject('', '# decisions', id, action));
    assert(!decisions.includes('Member1'));
    assert.throws(()=>reject(line,'',id,action));
    assert.throws(()=>reject('',decisions,id,action));
    assert.throws(()=>approve('',line,decisions));
    assert.throws(()=>reject('','',line+'\nextra',action));
  }
});
