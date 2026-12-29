const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {JSDOM} = require('jsdom');

const player = {id:'ABCD-2345-EFGH-6789',username:'Player'};
const connected = {...player,expires:Date.now()+86400000,token:'s'.repeat(43)};
const tick = () => new Promise(resolve=>setImmediate(resolve));

// Account, Join and Door share the current login but load their own scripts.
function browser(t, initial, {blocked=false}={}) {
  let saved = initial;
  let createdPassword;
  const calls = [];
  async function page(name,prepare,fragment='') {
    const dom = new JSDOM(fs.readFileSync(name+'.html','utf8'),{
      url:'https://prestigeclan.com/'+name+fragment,runScripts:'outside-only',
      pretendToBeVisual:true
    });
    const w = dom.window;
    t.after(()=>w.close());
    Object.defineProperty(w,'crypto',{value:crypto});
    Object.assign(w,{TextEncoder,TextDecoder});
    const find = selector => w.document.querySelector(selector);
    const run = file => vm.runInContext(fs.readFileSync(file,'utf8'),dom.getInternalVMContext(),{filename:file});
    w.fetch = async (url,options={})=>{
      if (url.endsWith('/decisions')) return Response.json({decisions:[]});
      if (url.includes('members.txt')) return new Response(player.id+' | '+player.username);
      if (url.includes('decisions.txt')) return new Response('');
      if (url==='/unauthID') return new Response('<script type="text/plain" id="ids"></script>');
      const action = url.split('/').pop();
      calls.push(action);
      if (action==='door' && blocked) return new Response(null,{status:403});
      if (action==='redeem' && JSON.parse(options.body).code==='a'.repeat(43)) {
        return Response.json({...connected,pin:'6d9j',receiptSecret:'new server secret'});
      }
      if (action==='login') {
        const body = JSON.parse(options.body);
        if (body.id===player.id && (body.pin==='1a2b' || (createdPassword && body.password===createdPassword))) {
          return Response.json({...connected,receiptSecret:'new server secret'});
        }
      } else if (new Headers(options.headers).get('x-account-session')===connected.token) {
        if (action==='session') return Response.json({...player,expires:connected.expires,hasPassword:!!createdPassword});
        if (action==='password') {
          const body=JSON.parse(options.body);
          assert.equal(body.id,player.id);
          createdPassword=body.password;
          return Response.json({hasPassword:true});
        }
        if (action==='door') return Response.json({...player,topic:JSON.parse(options.body).topic,messages:[],status:'Approved'});
      }
      return new Response(null,{status:401});
    };
    run('accounts.js');
    w.session = async (action,user,slot='current')=>{
      // A remembered guest in the old storage slot must not open Door.
      if (slot==='door') return action==='get' ? connected : undefined;
      if (action==='put') saved = {id:user.id,username:user.username,token:user.token,key:user.sessionKey,expires:user.expires};
      if (action==='delete') saved = undefined;
      return saved;
    };
    if (prepare) saved = await prepare(w);
    if (name==='join') {
      w.localStorage.setItem('prestige.pending.v1',player.id);
      w.localStorage.setItem('prestige.sent.'+player.id,'yes');
      const fetch=w.fetch;
      w.fetch=(url,opts)=>url.includes('members.txt') ? Promise.resolve(new Response('')) : fetch(url,opts);
      run('join.js');
    } else if (name==='door') {
      run('door-profile.js');
      run('door-links.js');
      run('door-gifs.js');
      run('door-reactions.js');
      run('door-notifications.js');
      run('door.js');
    } else {
      run('clan-admin.js');
      run('account.js');
      if (prepare) await find('#refresh').onclick();
    }
    await tick();
    return find;
  }
  return {page,calls,current:()=>saved};
}

test('Failed sign-out keeps the session available for retry',async t=>{
  const b=browser(t,connected);
  const page=await b.page('account');
  const w=page('#logout').ownerDocument.defaultView;
  w.fetch=async()=>new Response(null,{status:503});
  await page('#logout').onclick();
  assert.equal(b.current().token,connected.token);
  assert.equal(page('#logout').disabled,false);
  assert.match(page('#notice').textContent,/confirm sign-out/);
});

test('A saved Supabase login opens Account and Door without a second PIN',async t=>{
  const b = browser(t,connected);
  const account = await b.page('account');
  assert.equal(account('#login').hidden,true);
  assert.equal(account('#details').hidden,false);
  assert.equal(account('#account-door').hidden,false);
  assert.equal(account('#account-door').getAttribute('href'),'/door');
  const chat = await b.page('door');
  assert.equal(chat('#door-controls').hidden,false);
  assert.equal(chat('#door-login').hidden,true);
  assert.equal(chat('#door-user strong').textContent,player.username);
  assert.equal(chat('#door-user span').textContent,'Approved');
  assert.ok(b.calls.includes('session'));
  assert.ok(b.calls.includes('door'));
  assert.ok(!b.calls.includes('login'));
});

test('A returning applicant can create a password without a PIN or private link and use it after sign-out',async t=>{
  const b=browser(t,connected);
  const join=await b.page('join');
  assert.ok(join('a[href="/door"]'));
  assert.equal(join('dialog#door'),null);
  assert.equal(join('#join-finished').hidden,false);
  assert.equal(join('#setup-password').hidden,false);
  const setupLink=join('#setup-password');
  assert.equal(setupLink.getAttribute('href'),'/account#create-password');
  const account=await b.page('account',null,setupLink.hash);
  assert.equal(account('#login').hidden,true);
  assert.equal(account('#clan-admin').hidden,true);
  assert.equal(account('#create-password').hidden,false);
  const pw='Travel through snowy Mountains 🌲';
  account('#new-password').value=pw;
  account('#confirm-password').value='some other entry';
  await account('#create-password').onsubmit({preventDefault(){}});
  assert.match(account('#password-status').textContent,/match/);
  assert.ok(!b.calls.includes('password'));
  account('#confirm-password').value=pw;
  await account('#create-password').onsubmit({preventDefault(){}});
  assert.equal(account('#password-status').dataset.state,'saved');
  assert.equal(account('#create-password').hidden,true);
  assert.equal(account('#new-password').value,'');
  assert.ok(!JSON.stringify(b.current()).includes(pw));
  assert.equal((await b.page('join'))('#setup-password').hidden,true);
  assert.ok(!b.calls.includes('login') && !b.calls.includes('redeem'));
  const next=await b.page('account',async()=>undefined);
  assert.equal(next('#create-password').hidden,true);
  next('#member-id').value=player.id;
  next('#member-password').value=pw;
  await next('#login').onsubmit({preventDefault(){}});
  assert.equal(next('#details').hidden,false);
  assert.equal(next('#create-password').hidden,true);
  assert.equal(next('#member-password').value,'');
  assert.equal((await b.page('door'))('#door-controls').hidden,false);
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
  const unlinked=await b.page('door');
  assert.equal(unlinked('#door-controls').hidden,true);
  assert.equal(unlinked('#door-login').hidden,false);
  assert.deepEqual(b.calls,[]);
  assert.equal(b.current(),original);
  account('#use-pin').click();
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
  const chat = await b.page('door');
  assert.equal(chat('#door-controls').hidden,false);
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
  const chat=await b.page('door');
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

test('No stored login leaves Account and Door signed out',async t=>{
  const b = browser(t);
  const account = await b.page('account');
  assert.equal(account('#details').hidden,true);
  assert.equal(account('#login').hidden,false);
  const chat = await b.page('door');
  assert.equal(chat('#door-login').hidden,false);
  assert.equal(chat('#door-controls').hidden,true);
  assert.equal(chat('#door-feed').textContent,'');
  assert.equal(chat('#door-reveal'),null);
  assert.equal(b.current(),undefined);
  assert.deepEqual(b.calls,[]);
});

for (const [reason,credentials] of [
  ['revoked',{...connected,token:'x'.repeat(43)}],
  ['expired',{...connected,expires:Date.now()-1}]
]) {
  test('Door denies '+reason+' logins without creating a new identity',async t=>{
    const b = browser(t,credentials);
    const account = await b.page('account');
    assert.equal(account('#details').hidden,true);
    assert.equal(account('#login').hidden,false);
    const chat = await b.page('door');
    assert.equal(chat('#door-controls').hidden,true);
    assert.equal(chat('#door-login').hidden,false);
    assert.equal(chat('#door-feed').textContent,'');
    assert.deepEqual(b.calls,reason==='revoked' ? ['session','door'] : []);
    assert.equal(b.current(),credentials);
  });
}

test('A 403 blocks access on every visit without falling back to another identity',async t=>{
  const b=browser(t,connected,{blocked:true});
  for (let i=0;i<2;i++) {
    const chat=await b.page('door');
    assert.equal(chat('#door-controls').hidden,true);
    assert.equal(chat('#door-feed').textContent,'');
    assert.match(chat('#door-note').textContent,/access|block|ban/i);
    assert.equal(b.current(),connected);
  }
  assert.deepEqual(b.calls,['door','door']);
});
