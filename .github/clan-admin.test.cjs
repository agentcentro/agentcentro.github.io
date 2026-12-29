const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {JSDOM} = require('jsdom');

const owner = {id:'3EPE-A88B-HUHY-2JP2',token:'a'.repeat(43)};
const approved = {id:'ABCD-2345-EFGH-6789',username:'Player',status:'Approved'};
const waiting = {id:'WXYZ-2345-EFGH-6789',username:'Player',status:'Waiting'};

function browser(t) {
  const dom = new JSDOM('<section id="clan-admin" hidden></section>',{
    url:'https://prestigeclan.com/account',runScripts:'outside-only'
  });
  const w = dom.window;
  t.after(()=>w.close());
  const panel = w.document.querySelector('#clan-admin');
  const calls = [];
  let members = [{id:owner.id,username:'Centroscape',status:'Approved'},approved,waiting];
  w.TextEncoder = TextEncoder;
  w.fetch = async (url,options)=>{
    const body = JSON.parse(options.body);
    calls.push({url,method:options.method,headers:new Headers(options.headers),body});
    if (['guest','restore'].includes(body.op)) {
      members = members.map(player=>player.id===body.target ? {...player,status:body.op==='guest'?'Guest':'Approved'} : player);
    } else members = members.filter(player=>player.id!==body.target);
    return Response.json({members});
  };
  for (const file of ['accounts.js','clan-admin.js']) {
    vm.runInContext(fs.readFileSync(file,'utf8'),dom.getInternalVMContext(),{filename:file});
  }
  return {w,panel,calls};
}

test('Only an owner session loads clan controls and the owner cannot be targeted',async t=>{
  const {w,panel,calls} = browser(t);
  for (const user of [null,{id:owner.id},{...waiting,token:'s'.repeat(43)}]) {
    await w.showClanAdmin(user);
    assert.equal(panel.hidden,true);
    assert.equal(panel.childElementCount,0);
  }
  assert.equal(calls.length,0);
  await w.showClanAdmin(owner);
  assert.equal(calls.length,1);
  assert.match(calls[0].url,/\/accounts\/clan$/);
  assert.equal(calls[0].method,'POST');
  assert.equal(calls[0].headers.get('x-account-session'),owner.token);
  assert.deepEqual(calls[0].body,{op:'list'});
  assert.equal(panel.hidden,false);
  const rows = [...panel.querySelectorAll('li')];
  assert.deepEqual(rows.map(row=>row.querySelector('code').textContent),[approved.id,waiting.id]);
  assert.deepEqual(rows.map(row=>row.querySelector('[data-status]').textContent),['Approved','Waiting']);
  for (const row of rows) {
    assert.deepEqual([...row.querySelectorAll('button')].map(b=>b.textContent),['Make Guest','Remove','Ban']);
  }
  w.dispatchEvent(new w.Event('pagehide'));
  assert.equal(panel.hidden,true);
  assert.equal(panel.textContent,'');
});

test('Owner creates, reuses and clears cosmetic roles without changing Guest status',async t=>{
  const {w,panel}=browser(t);
  const roles=[{name:'hanah',label:'Mother',icon:'heart'}];
  const member={...waiting,status:'Guest',specialRole:'hanah'};
  const calls=[];
  w.fetch=async(url,options)=>{
    const body=JSON.parse(options.body);
    if (body.op==='role') {
      calls.push(body);
      member.specialRole=body.role?.name || null;
      if (body.role?.label) roles.push(body.role);
    }
    return Response.json({members:[member],roles});
  };
  await w.showClanAdmin(owner);
  assert.match(panel.querySelector('summary').textContent,/♥ Mother/);
  async function save(value) {
    const form=panel.querySelector('form');
    const select=form.querySelector('select');
    select.value=value;
    select.onchange();
    if (value==='+') {
      const [name,label]=form.querySelectorAll('input');
      name.value='friend';
      label.value='Friend';
      form.querySelector('fieldset select').value='star';
    }
    assert.ok(form.checkValidity());
    await form.onsubmit({preventDefault(){}});
    assert.equal(panel.querySelector('[data-status]').textContent,'Guest');
  }
  await save('+');
  assert.deepEqual(calls[0],{op:'role',target:member.id,role:{name:'friend',label:'Friend',icon:'star'}});
  await save('hanah');
  assert.deepEqual(calls[1].role,{name:'hanah'});
  await save('');
  assert.equal(calls[2].role,null);
});

test('Guest assignment and restoration keep the same player in Manage clan',async t=>{
  const {w,panel,calls}=browser(t);
  w.confirm=()=>true;
  await w.showClanAdmin(owner);
  for (const op of ['guest','restore']) {
    await panel.querySelector('[data-op='+op+']').onclick();
    assert.deepEqual(calls.at(-1).body,{op,target:approved.id});
    assert.equal(panel.querySelector('[data-status]').textContent,op==='guest'?'Guest':'Approved');
    assert.equal(panel.querySelector('code').textContent,approved.id);
  }
});

test('Account refresh picks up approvals in the same session and preserves unchanged controls',async t=>{
  const {w,panel} = browser(t);
  await w.showClanAdmin(owner);
  const button = panel.querySelector('[data-op=remove]');
  button.focus();
  await w.showClanAdmin(owner);
  assert.equal(w.document.activeElement,button);
  w.fetch = async ()=>new Response(null,{status:503});
  await w.showClanAdmin(owner);
  assert.equal(panel.querySelector('[data-op=remove]'),button);
  assert.equal(button.disabled,false);
  assert.match(panel.textContent,/last known/);
  assert.equal(panel.querySelector('[data-status=Waiting]').textContent,'Waiting');
  w.fetch = async ()=>Response.json({members:[approved,{...waiting,status:'Approved'}]});
  await w.showClanAdmin(owner);
  assert.equal(panel.querySelectorAll('[data-status=Approved]').length,2);
  assert.equal(panel.querySelector('[data-status=Waiting]'),null);
  assert.equal(panel.querySelector('[role=status]').textContent,'');
  await panel.querySelector('header button').onclick();
  assert.ok([...panel.querySelectorAll('button')].every(b=>!b.disabled));
});

test('A delayed automatic refresh cannot undo a newer removal in the owner panel',async t=>{
  const {w,panel} = browser(t);
  await w.showClanAdmin(owner);
  let reply;
  const request = w.fetch;
  w.fetch = ()=>new Promise(resolve=>{ reply=resolve; });
  const background = w.showClanAdmin(owner);
  w.fetch = request;
  w.confirm = ()=>true;
  await panel.querySelector('[data-op=remove]').onclick();
  reply(Response.json({members:[approved,waiting]}));
  await background;
  assert.equal(panel.querySelectorAll('li').length,1);
  assert.equal(panel.querySelector('code').textContent,waiting.id);
});

test('Cancel keeps both applications and confirmed actions target the selected ID',async t=>{
  const {w,panel,calls} = browser(t);
  await w.showClanAdmin(owner);
  for (const [op,member,impact] of [
    ['remove',waiting,/can reapply/i],['ban',approved,/cannot reapply/i]
  ]) {
    const row = [...panel.querySelectorAll('li')].find(item=>item.textContent.includes(member.id));
    const button = row.querySelector('[data-op="'+op+'"]');
    const before = calls.length;
    let prompt;
    w.confirm = text=>{ prompt=text; return false; };
    await button.onclick();
    assert.ok(prompt.includes(member.id));
    assert.match(prompt,impact);
    assert.equal(calls.length,before);
    assert.ok(panel.contains(row));
    w.confirm = ()=>true;
    const pending = button.onclick();
    assert.ok([...panel.querySelectorAll('button')].every(b=>b.disabled));
    await pending;
    assert.equal(calls.length,before+1);
    assert.deepEqual(calls.at(-1).body,{op,target:member.id});
    assert.equal(calls.at(-1).headers.get('x-account-session'),owner.token);
    assert.ok(!panel.textContent.includes(member.id));
  }
  assert.equal(panel.querySelectorAll('li').length,0);
  assert.match(panel.querySelector('[role=status]').textContent,/no other players/i);
});

test('Expired sessions and late replies cannot restore another player’s controls',async t=>{
  const {w,panel,calls} = browser(t);
  await w.showClanAdmin(owner);
  const oldButton = panel.querySelector('[data-op=ban]');
  let reply;
  w.fetch = ()=>new Promise(resolve=>{ reply=resolve; });
  const refresh = panel.querySelector('header button').onclick();
  w.showClanAdmin({...approved,token:'s'.repeat(43)});
  reply(Response.json({members:[waiting]}));
  await refresh;
  assert.equal(panel.hidden,true);
  assert.equal(panel.textContent,'');
  w.confirm = ()=>true;
  w.fetch = async ()=>{ calls.push('unexpected'); };
  await oldButton.onclick();
  assert.equal(calls.length,1);
  for (const status of [401,403]) {
    w.fetch = async ()=>new Response(null,{status});
    await w.showClanAdmin(owner);
    assert.equal(panel.hidden,true);
    assert.equal(panel.textContent,'');
  }
});
