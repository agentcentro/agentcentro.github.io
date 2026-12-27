const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {JSDOM} = require('jsdom');

const player = {id:'ABCD-2345-EFGH-6789',username:'Player'};
const connected = {...player,expires:Date.now()+86400000,token:'s'.repeat(43)};
const guest = {id:'TEST-4444-DOOR-5555',username:'Guest_5572',expires:Date.now()+86400000,token:'g'.repeat(43)};
const tick = () => new Promise(resolve=>setImmediate(resolve));

// Guest credential persistence and recovery use WebCrypto across multiple turns.
async function waitFor(ready) {
  const deadline=Date.now()+2500;
  while (!ready()) {
    if(Date.now()>=deadline) assert.fail('Timed out waiting for '+ready);
    await new Promise(resolve=>setTimeout(resolve,10));
  }
}

// Account and Join share the current login, but each loads its own scripts.
function browser(t, initial, {blocked=false}={}) {
  const saved = {current:initial};
  const calls = [];
  async function page(name,prepare,fragment='') {
    const dom = new JSDOM(fs.readFileSync(name+'.html','utf8'),{
      url:'https://prestigeclan.com/'+name+(name==='join'?'#door':fragment),runScripts:'outside-only',
      pretendToBeVisual:true
    });
    const w = dom.window;
    t.after(()=>w.close());
    Object.defineProperty(w,'crypto',{value:crypto});
    Object.assign(w,{TextEncoder,TextDecoder});
    const find = selector => w.document.querySelector(selector);
    const run = file => vm.runInContext(fs.readFileSync(file,'utf8'),dom.getInternalVMContext(),{filename:file});
    w.fetch = async (url,options={})=>{
      if (url.includes('members.txt')) return new Response(player.id+' | '+player.username);
      if (url.includes('decisions.txt')) return new Response('');
      if (url==='/unauthID') return new Response('<script type="text/plain" id="ids"></script>');
      const action = url.split('/').pop();
      calls.push(action);
      const token = new Headers(options.headers).get('x-account-session');
      if (action==='guest' && options.method==='POST') {
        return Response.json({...guest,pin:'2f7d'},{status:201});
      }
      if (action==='door' && blocked) return new Response(null,{status:403});
      if (action==='door' && token===guest.token) {
        return Response.json({username:guest.username,status:'Waiting',moderator:false,messages:[]});
      }
      if (action==='redeem' && JSON.parse(options.body).code==='a'.repeat(43)) {
        return Response.json({...connected,pin:'6d9j',receiptSecret:'new server secret'});
      }
      if (action==='login') {
        const body = JSON.parse(options.body);
        if (body.id===guest.id && body.pin==='2f7d') {
          return Response.json({...guest,receiptSecret:'guest secret'});
        }
        if (body.id===player.id && body.pin==='1a2b') {
          return Response.json({...connected,receiptSecret:'new server secret'});
        }
      } else if (token===connected.token) {
        if (action==='session') return Response.json({...player,expires:connected.expires});
        if (action==='door') return Response.json({...player,messages:[],status:'Approved'});
      }
      return new Response(null,{status:401});
    };
    run('accounts.js');
    w.session = async (action,user,slot='current')=>{
      if (action==='put') saved[slot] = {id:user.id,username:user.username,token:user.token,key:user.sessionKey,expires:user.expires};
      if (action==='delete') delete saved[slot];
      return saved[slot];
    };
    if (prepare) saved.current = await prepare(w);
    if (name==='join') {
      find('#door').showModal = ()=>find('#door').open=true;
      run('door.js');
      assert.ok(find('#door').open);
      await waitFor(()=>!find('#door-controls').hidden || /access|block|ban/i.test(find('#door-note').textContent));
    } else {
      run('account.js');
      if (prepare) await find('#refresh').onclick();
    }
    await tick();
    return find;
  }
  return {page,calls,current:()=>saved.current,guest:()=>saved.door};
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
  assert.equal(chat('#door-user strong').textContent,player.username);
  assert.equal(chat('#door-user span').textContent,'Approved');
  assert.equal(chat('#door-reveal').hidden,true);
  assert.ok(!b.calls.includes('guest'));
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
  assert.equal(account('#login').hidden,true);
  assert.equal(account('#account-door').closest('[hidden]'),null);
  assertGuest(await b.page('join'));
  assert.equal(b.current(),original);
  account('#use-pin').click();
  assert.equal(account('#login').hidden,false);
  assert.equal(account('#member-id').value,player.id);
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
  assert.equal(chat('#door-user strong').textContent,player.username);
  assert.equal(chat('#door-user span').textContent,'Approved');
  assert.equal(b.calls.filter(action=>action==='login').length,2);
});

test('Opening a private link signs in automatically, shows the new PIN once and opens Door',async t=>{
  const b=browser(t);
  const account=await b.page('account',null,'#welcome='+'a'.repeat(43));
  assert.equal(account('#notice').ownerDocument.location.hash,'');
  assert.equal(account('#generated-pin').textContent,'6d9j');
  assert.equal(account('#new-pin').hidden,false);
  assert.equal(account('#login').hidden,true);
  assert.equal(account('#account-door').hidden,false);
  assert.equal(b.current().token,connected.token);
  assert.equal(b.current().pin,undefined);
  account('#hide-pin').click();
  assert.equal(account('#generated-pin').textContent,'');
  const again=await b.page('account');
  assert.equal(again('#new-pin').hidden,true);
  const chat=await b.page('join');
  assert.equal(chat('#door-controls').hidden,false);
  assert.ok(!b.calls.includes('login'));
});

test('Invalid links leave the existing account alone',async t=>{
  const b=browser(t,connected);
  const account=await b.page('account',null,'#welcome='+'x'.repeat(43));
  assert.equal(account('#new-pin').hidden,true);
  assert.equal(account('#notice').hidden,false);
  assert.match(account('#notice').textContent,/expired/);
  assert.equal(b.current(),connected);
});

function assertGuest(chat) {
  assert.equal(chat('#door-controls').hidden,false);
  assert.equal(chat('#door-user strong').textContent,guest.username);
  assert.equal(chat('#door-user span').textContent,'Waiting');
  assert.equal(chat('#door-feed button'),null);
  assert.equal(chat('#door-reveal').hidden,false);
  assert.equal(chat('#door-recovery').hidden,true);
}

test('Opening Door twice creates just one guest and leaves clan sign-in untouched',async t=>{
  const b = browser(t);
  const account = await b.page('account');
  assert.equal(account('#details').hidden,true);
  assert.equal(account('#login').hidden,false);
  assert.equal(account('#account-door').closest('[hidden]'),null);
  assert.deepEqual(b.calls,[]);
  assertGuest(await b.page('join'));
  assert.equal(b.guest().token,guest.token);
  assert.ok(b.guest().key);
  assert.ok(!JSON.stringify(b.guest()).includes('2f7d'));
  const returning=await b.page('join');
  assertGuest(returning);
  returning('#door-reveal').click();
  await waitFor(()=>returning('#door-code').textContent.includes('2f7d'));
  assert.ok(returning('#door-code').textContent.includes(guest.id));
  assert.equal(returning('#door-recovery').hidden,false);
  returning('#door-reveal').click();
  assert.equal(returning('#door-recovery').hidden,true);
  assert.equal(b.current(),undefined);
  assert.equal(b.calls.filter(action=>action==='guest').length,1);
  assert.ok(!b.calls.includes('login'));
});

test('Expired guest sessions renew automatically without changing player ID',async t=>{
  const b=browser(t);
  assertGuest(await b.page('join'));
  const previous=b.guest();
  previous.expires=Date.now()-100;
  const returning=await b.page('join');
  assertGuest(returning);
  assert.equal(b.guest().id,previous.id);
  assert.ok(b.guest().expires>Date.now());
  assert.equal(b.calls.filter(action=>action==='guest').length,1);
  assert.equal(b.calls.filter(action=>action==='login').length,1);
});

for (const [state,credentials] of [
  ['revoked',{...connected,token:'x'.repeat(43)}],
  ['expired',{...connected,expires:Date.now()-1000}]
]) {
  test((state==='expired'?'An ':'A ')+state+' login gives no clan access and can chat only as a guest',async t=>{
    const b = browser(t,credentials);
    const account = await b.page('account');
    assert.equal(account('#details').hidden,true);
    assert.equal(account('#login').hidden,false);
    if(state==='revoked') assert.ok(b.calls.includes('session'));
    assertGuest(await b.page('join'));
    assert.ok(!b.calls.includes('login'));
    assert.equal(b.current(),credentials);
  });
}

for (const [kind,initial] of [['member',connected],['guest',undefined]]) {
  test('A blocked '+kind+' cannot get a replacement identity by reopening Door',async t=>{
    const b = browser(t,initial,{blocked:true});
    for(let i=0;i<2;i++) {
      const chat=await b.page('join');
      assert.equal(chat('#door-controls').hidden,true);
      assert.equal(chat('#door-feed').textContent,'');
      assert.match(chat('#door-note').textContent,/access|block|ban/i);
    }
    assert.equal(b.calls.filter(action=>action==='guest').length,initial?0:1);
    assert.equal(b.current(),initial);
  });
}
