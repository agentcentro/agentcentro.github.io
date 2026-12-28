const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {JSDOM} = require('jsdom');

const tick = () => new Promise(resolve=>setImmediate(resolve));
const general = 'general';
const meeting = 'meeting-corridor';

async function openDoor(t,status) {
  const {window:w}=new JSDOM(fs.readFileSync('door.html','utf8'),{
    url:'https://prestigeclan.com/door',runScripts:'outside-only',pretendToBeVisual:true
  });
  t.after(()=>w.close());
  const find=selector=>w.document.querySelector(selector);
  const button=topic=>find('button[data-topic="'+topic+'"]');
  const input=find('#door-compose textarea');
  const user={id:'ABCD-2345-EFGH-6789',token:'s'.repeat(43),username:'Player',expires:Date.now()+60000};
  const server={status,blocked:false};
  const messages={[general]:[],[meeting]:[]};
  const requests=[];
  let seq=0;
  w.session=async()=>server.status ? user : undefined;
  w.accountApi='/api/accounts';
  w.accountHeaders=token=>({'X-Account-Session':token});
  w.fetch=async(url,options)=>{
    const payload=JSON.parse(options.body);
    requests.push(payload);
    assert.equal(url,'/api/accounts/door');
    assert.equal(options.headers['X-Account-Session'],user.token);
    if(server.blocked) return new Response(null,{status:403});
    const {topic,op,text}=payload;
    if(topic===meeting && server.status!=='Approved') {
      return Response.json({code:'approval_required'},{status:403});
    }
    assert.ok([general,meeting].includes(topic));
    const player={username:user.username,status:server.status};
    if(op==='send') messages[topic].push({...player,text,seq:++seq,sent:new Date().toISOString()});
    return Response.json({...player,topic,messages:messages[topic]});
  };
  function type(text) {
    input.value=text;
    input.dispatchEvent(new w.Event('input',{bubbles:true}));
  }
  async function post(text) {
    type(text);
    find('#door-send').click();
    await tick();
  }
  async function select(topic) {
    button(topic).click();
    await tick();
  }
  async function refresh() {
    w.dispatchEvent(new w.Event('focus'));
    await tick();
  }
  w.eval(fs.readFileSync('door.js','utf8'));
  await tick();
  return {w,find,button,input,server,requests,type,post,select,refresh};
}

test('Door requires a session, lets waiting players send plain text only in general and clears on ban',async t=>{
  const {find,button,server,requests,post,select,refresh}=await openDoor(t);
  assert.equal(find('#door-login').hidden,false);
  assert.equal(find('#door-controls').hidden,true);
  assert.deepEqual(requests,[]);
  server.status='Waiting';
  await refresh();
  assert.equal(find('#door-user span').textContent,'Waiting');
  assert.equal(find('#door-controls').hidden,false);
  assert.equal(find('#door-login').hidden,true);
  assert.equal(button(meeting).disabled,true);
  await select(meeting);
  await post('<img src=x>');
  assert.equal(find('#door-feed article p').textContent,'<img src=x>');
  assert.equal(find('#door-feed article p img'),null);
  assert.ok(find('#door-feed article time'));
  assert.equal(find('#door-feed article button'),null);
  assert.deepEqual(requests.map(r=>[r.op,r.topic]),[['read',general],['send',general]]);
  server.blocked=true;
  await refresh();
  assert.equal(find('#door-feed').textContent,'');
  assert.equal(find('#door-controls').hidden,true);
  assert.equal(find('#door-login').hidden,true);
});

test('Approved members switch between separate message histories and drafts',async t=>{
  const {find,button,input,requests,type,post,select}=await openDoor(t,'Approved');
  const feed=find('#door-feed');
  assert.equal(button(meeting).disabled,false);
  await post('Open chat');
  type('General draft');
  await select(meeting);
  assert.equal(input.value,'');
  assert.ok(!feed.textContent.includes('Open chat'));
  await post('Private chat');
  assert.equal(find('#door-feed article p').textContent,'Private chat');
  type('Meeting draft');
  await select(general);
  assert.equal(input.value,'General draft');
  assert.equal(find('#door-feed article p').textContent,'Open chat');
  assert.ok(!feed.textContent.includes('Private chat'));
  await select(meeting);
  assert.equal(input.value,'Meeting draft');
  assert.equal(find('#door-feed article p').textContent,'Private chat');
  assert.deepEqual(requests.filter(r=>r.op==='send').map(r=>[r.topic,r.text]),
    [[general,'Open chat'],[meeting,'Private chat']]);
});

test('Losing approval clears meeting messages and draft without posting to general',async t=>{
  const {find,button,input,server,requests,type,post,select,refresh}=await openDoor(t,'Approved');
  await select(meeting);
  await post('Private chat');
  assert.equal(find('#door-feed article p').textContent,'Private chat');
  type('Private draft');
  server.status='Waiting';
  await refresh();
  assert.ok(!find('#door-feed').textContent.includes('Private chat'));
  assert.ok(!input.value.includes('Private draft'));
  assert.equal(button(meeting).disabled,true);
  assert.equal(requests.filter(r=>r.op==='send').length,1);
});

test('Search filters the current conversation and resets on topic changes',async t=>{
  const {w,find,post,select}=await openDoor(t,'Approved');
  await post('One');
  await post('Two');
  find('#search-toggle').click();
  const search=find('#search');
  search.value='tWo';
  search.dispatchEvent(new w.Event('input'));
  assert.equal(find('#door-feed article p').textContent,'Two');
  assert.ok(!find('#door-feed').textContent.includes('One'));
  await select(meeting);
  assert.equal(search.value,'');
  assert.equal(find('#search-box').hidden,true);
  assert.equal(find('#door-feed article'),null);
});

test('A response for the wrong topic is never rendered',async t=>{
  const {w,find,post,refresh}=await openDoor(t,'Approved');
  await post('Open chat');
  w.fetch=async()=>Response.json({
    username:'Player',status:'Approved',topic:meeting,
    messages:[{username:'Player',status:'Approved',text:'Private chat',sent:new Date().toISOString()}]
  });
  await refresh();
  assert.ok(!find('#door-feed').textContent.includes('Private chat'));
});

test('A delayed meeting poll cannot put private messages into general',async t=>{
  const {w,find,select,post,refresh}=await openDoor(t,'Approved');
  await post('Open chat');
  await select(meeting);
  await post('Private chat');
  const fetch=w.fetch;
  let release;
  w.fetch=(url,options)=>new Promise(resolve=>{release=()=>resolve(fetch(url,options));});
  await refresh();
  w.fetch=fetch;
  await select(general);
  assert.equal(find('#door-feed article p').textContent,'Open chat');
  release();
  await tick();
  assert.equal(find('#door-feed article p').textContent,'Open chat');
  assert.ok(!find('#door-feed').textContent.includes('Private chat'));
});
