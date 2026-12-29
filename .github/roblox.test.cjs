const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {JSDOM}=require('jsdom');
const user={name:'Roblox',id:1,displayName:'Roblox'};
const ok=()=>Response.json({data:[user]});

test('Public lookup only sends one valid username to Roblox and checks the returned identity',async()=>{
  const {robloxLookup,accountHandler}=await import('../supabase/functions/accounts/handler.mjs');
  const handler=accountHandler('test',assert.fail,assert.fail);
  const bad=await handler(new Request('https://example.org/accounts/roblox',{method:'POST',body:JSON.stringify({username:'https://example.org'})}));
  assert.equal(bad.status,400);
  const result=await robloxLookup('roblox',async(url,opts)=>{
    assert.equal(url,'https://users.roblox.com/v1/usernames/users');
    assert.deepEqual(JSON.parse(opts.body),{usernames:['roblox'],excludeBannedUsers:false});
    return ok();
  });
  assert.deepEqual(await result.json(),{data:[user]});
  assert.equal((await robloxLookup('SomeoneElse',ok)).status,502);
  assert.equal((await robloxLookup('Roblox',()=>new Response(null,{status:429}))).status,429);
});

test('Join Clan backs up failed profile checks, keeps answers and distinguishes unknown names',async t=>{
  const dom=new JSDOM(fs.readFileSync('join.html','utf8'),{url:'https://prestigeclan.com/join',runScripts:'outside-only'});
  t.after(()=>dom.window.close());
  const w=dom.window;
  w.accountApi='/api/accounts';
  w.pendingReceipt=async()=>({pending:false});
  w.watchPending=()=>{};
  w.eval(fs.readFileSync('join.js','utf8'));
  const find=s=>w.document.querySelector(s);
  const submit=s=>find(s).dispatchEvent(new w.Event('submit',{cancelable:true}));
  find('#roblox-name').value=' @roblox ';
  find('#rivals-level').value='Average';
  submit('#join-application');
  assert.equal(find('#roblox-name').value,'roblox');
  find('#join-description').value='Saved answer';
  submit('#description-form');
  const check=async()=>{submit('#join-terms');await new Promise(resolve=>setImmediate(resolve));};
  let calls=[];
  w.fetch=async url=>{calls.push(url);return Response.json({data:[]});};
  await check();
  assert.match(find('#username-error').textContent,/No Roblox profile/);
  assert.deepEqual(calls,['/api/accounts/roblox']);
  submit('#join-application');
  submit('#description-form');
  w.fetch=async()=>new Response(null,{status:429});
  await check();
  assert.match(find('#lookup-status').textContent,/Wait a minute/);
  assert.equal(find('#join-description').value,'Saved answer');
  assert.equal(find('#join-terms button').disabled,false);
  w.fetch=async url=>{if(url.startsWith('https://users.roproxy.com/'))return ok();throw Error('offline');};
  await check();
  assert.equal(find('#profile-review').hidden,false);
  assert.equal(find('#profile-link').href,'https://www.roblox.com/users/1/profile');
  assert.equal(find('#profile-avatar').hidden,true);
});
