const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {JSDOM} = require('jsdom');

const player = {id:'ABCD-2345-EFGH-6789',username:'Player'};
const connected = {...player,expires:Date.now()+86400000,token:'s'.repeat(43)};
const tick = () => new Promise(resolve=>setImmediate(resolve));

// Account and Join share the current login, but each loads its own scripts.
function browser(t, initial) {
  let saved = initial;
  const calls = [];
  async function page(name,prepare) {
    const dom = new JSDOM(fs.readFileSync(name+'.html','utf8'),{
      url:'https://prestigeclan.com/'+name+(name==='join'?'#door':''),runScripts:'outside-only'
    });
    const w = dom.window;
    t.after(()=>w.close());
    Object.defineProperty(w,'crypto',{value:crypto});
    const find = selector => w.document.querySelector(selector);
    const run = file => vm.runInContext(fs.readFileSync(file,'utf8'),dom.getInternalVMContext(),{filename:file});
    w.fetch = async (url,options={})=>{
      if (url.includes('members.txt')) return new Response(player.id+' | '+player.username);
      if (url.includes('decisions.txt')) return new Response('');
      if (url==='/unauthID') return new Response('<script type="text/plain" id="ids"></script>');
      const action = url.split('/').pop();
      calls.push(action);
      if (action==='login') {
        const body = JSON.parse(options.body);
        if (body.id===player.id && body.pin==='1a2b') {
          return Response.json({...connected,receiptSecret:'new server secret'});
        }
      } else if (new Headers(options.headers).get('x-account-session')===connected.token) {
        if (action==='session') return Response.json({...player,expires:connected.expires});
        if (action==='door') return Response.json({...player,messages:[],status:'Approved'});
      }
      return new Response(null,{status:401});
    };
    run('accounts.js');
    w.session = async (action,user)=>{
      if (action==='put') saved = {id:user.id,username:user.username,token:user.token,key:user.sessionKey,expires:user.expires};
      if (action==='delete') saved = undefined;
      return saved;
    };
    if (prepare) saved = await prepare(w);
    if (name==='join') {
      find('#door').showModal = ()=>find('#door').open=true;
      run('door.js');
      assert.ok(find('#door').open);
    } else {
      run('account.js');
      if (prepare) await find('#refresh').onclick();
    }
    await tick();
    return find;
  }
  return {page,calls,current:()=>saved};
}

test('A saved Supabase login opens Account and Door without a second PIN',async t=>{
  const b = browser(t,connected);
  const account = await b.page('account');
  assert.equal(account('#login').hidden,true);
  assert.equal(account('#details').hidden,false);
  assert.equal(account('#account-door').hidden,false);
  assert.equal(account('#account-door').getAttribute('href'),'/join#door');
  const chat = await b.page('join');
  assert.equal(chat('#door-controls').hidden,false);
  assert.equal(chat('#door-login').hidden,true);
  assert.ok(b.calls.includes('session'));
  assert.ok(b.calls.includes('door'));
  assert.ok(!b.calls.includes('login'));
});

test('An old receipt links with a verified PIN and keeps the application key',async t=>{
  const b = browser(t);
  const account = await b.page('account',async w=>{
    const receipt = await w.registerReceipt({...player,password:'legacy password',description:'Private draft'});
    return {id:player.id,key:receipt.sessionKey};
  });
  const original = b.current();
  assert.equal(account('#details').hidden,false);
  assert.equal(account('#login').hidden,false);
  assert.equal(account('#member-id').value,player.id);
  assert.equal(account('#account-door').hidden,true);
  async function enter(pin) {
    account('#member-password').value=pin;
    await account('#login').onsubmit({preventDefault(){}});
  }
  await enter('9z8y');
  assert.equal(b.current(),original);
  assert.equal(b.current().token,undefined);
  assert.equal(account('#login').hidden,false);
  await enter('1a2b');
  assert.equal(b.current().token,connected.token);
  assert.equal(b.current().key,original.key);
  assert.equal(account('#login').hidden,true);
  assert.equal(account('#account-door').hidden,false);
  const chat = await b.page('join');
  assert.equal(chat('#door-controls').hidden,false);
  assert.equal(b.calls.filter(action=>action==='login').length,2);
});

test('No stored login leaves Account and Door signed out',async t=>{
  const b = browser(t);
  const account = await b.page('account');
  assert.equal(account('#details').hidden,true);
  assert.equal(account('#login').hidden,false);
  const chat = await b.page('join');
  assert.equal(chat('#door-login').hidden,false);
  assert.equal(chat('#door-controls').hidden,true);
  assert.equal(b.current(),undefined);
  assert.deepEqual(b.calls,[]);
});

test('A revoked token cannot open Account or Door even before local expiry',async t=>{
  const b = browser(t,{...connected,token:'x'.repeat(43)});
  const account = await b.page('account');
  assert.equal(account('#details').hidden,true);
  assert.equal(account('#login').hidden,false);
  const chat = await b.page('join');
  assert.equal(chat('#door-controls').hidden,true);
  assert.equal(chat('#door-login').hidden,false);
  assert.ok(b.calls.includes('session'));
  assert.ok(!b.calls.includes('login'));
});
