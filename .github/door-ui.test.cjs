const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {JSDOM} = require('jsdom');

const tick = () => new Promise(resolve=>setImmediate(resolve));
const general = 'general';
const meeting = 'meeting-corridor';

async function openDoor(t,status,configure=()=>{}) {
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
  function speak(topic,username,status,text) {
    const speaker=username===user.username ? 'self' : undefined;
    messages[topic].push({username,speaker,status,text,seq:++seq,sent:new Date().toISOString()});
  }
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
    if(op==='set_voice' && server.owner) server.voiceEnabled=payload.enabled;
    const player={isOwner:server.owner,voiceEnabled:server.voiceEnabled,username:user.username,status:server.status,speaker:'self',online:server.online};
    if(op==='send' && server.pause) return Response.json({retryAfter:server.pause},{status:429});
    if(op==='send') {
      speak(topic,player.username,player.status,text);
      messages[topic].at(-1).mine=true;
    }
    return Response.json({...player,participants:server.participants,specialRoles:server.specialRoles,topic,messages:messages[topic]});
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
  configure(w);
  for (const script of ['door-profile','door-links','door-gifs','door-reactions','door-notifications','door-voice','door']) w.eval(fs.readFileSync(script+'.js','utf8'));
  await tick();
  return {w,find,button,input,server,requests,type,post,select,refresh,speak};
}

test('Rules are read-only, keep drafts and never request a private room',async t=>{
  for (const status of ['Waiting','Guest','Approved']) {
    const {find,button,select,refresh,requests,type,input,server}=await openDoor(t,status);
    type('unsent');
    await select('rules');
    await refresh();
    assert.equal(find('#door-rules').hidden,false);
    assert.equal(find('#rules-copy').querySelectorAll('p').length,6);
    assert.equal(find('#rules-copy .consequence').textContent,"If a rule is broken. you will be banned from the clan permenantly\n(if its harassment then you will be penalized by mute)");
    assert.equal(find('#door-controls').hidden,true);
    assert.equal(find('.conversation').hidden,true);
    assert.equal(find('#search-toggle').hidden,true);
    assert.equal(button('rules').getAttribute('aria-current'),'true');
    assert.ok(requests.every(r=>r.op==='read' && r.topic===general));
    await select(general);
    assert.equal(input.value,'unsent');
    assert.equal(find('#door-rules').hidden,true);
    assert.equal(find('#door-controls').hidden,false);
    await select('rules');
    server.blocked=true;
    await refresh();
    assert.equal(find('#door-rules').hidden,true);
    assert.equal(button('rules').disabled,true);
  }
});

test('Meeting voice stays connected across text channels until Leave in General',async t=>{
  const ops=[];
  const track={readyState:'live',stop(){this.readyState='ended';}};
  const {find,select,post,server}=await openDoor(t,'Approved',w=>{
    w.RTCPeerConnection=class {};
    w.navigator.mediaDevices={getUserMedia:async()=>({
      getAudioTracks:()=>[track],getTracks:()=>[track]
    })};
    const chat=w.fetch;
    w.fetch=async(url,options)=>{
      if(!url.endsWith('/voice')) return chat(url,options);
      ops.push(JSON.parse(options.body).op);
      return Response.json({call:'abc',peers:[]});
    };
  });
  server.voiceEnabled=true;
  await select(meeting);
  await find('#voice-join').onclick();
  find('#voice-mic').click();
  await tick();
  await select(general);
  await post('Still here');
  assert.equal(track.enabled,true);
  assert.equal(track.readyState,'live');
  assert.equal(find('#voice-panel').hidden,false);
  find('#voice-mic').click();
  await tick();
  await select(meeting);
  await select(general);
  assert.equal(track.enabled,false);
  assert.deepEqual(ops,['join','poll','poll']);
  find('#voice-leave').click();
  assert.equal(ops.at(-1),'leave');
  assert.equal(track.readyState,'ended');
  assert.equal(find('#voice-panel').hidden,true);
});

test('The participant panel toggles locally without opening another chat',async t=>{
  const {find,requests}=await openDoor(t,'Approved');
  const toggle=find('#participants-toggle');
  const panel=find('#participants-panel');
  const hidden=panel.hidden;
  for (const expected of [!hidden,hidden]) {
    toggle.click();
    assert.equal(panel.hidden,expected);
    assert.equal(toggle.getAttribute('aria-expanded'),String(!expected));
  }
  assert.deepEqual(requests,[{op:'read',topic:general}]);
});

test('Participant names are read-only, deduplicated within a topic and cleared on loss of access',async t=>{
  const {find,speak,select,refresh,server}=await openDoor(t,'Approved');
  const list=find('#participants-list');
  assert.match(list.textContent,/Player/);
  speak(general,'Player','Approved','Welcome');
  speak(general,'LobbyFan','Waiting','Hello');
  speak(general,'LobbyFan','Waiting','Again');
  speak(general,'Twin','Approved','Ready');
  speak(general,'Twin','Waiting','Here');
  speak(meeting,'TeamRep','Approved','Meeting notes');
  await refresh();
  assert.equal(list.textContent.match(/Player/g)?.length,1);
  assert.equal(list.textContent.match(/LobbyFan/g)?.length,1);
  assert.equal(list.textContent.match(/Twin/g)?.length,2);
  assert.doesNotMatch(list.textContent,/TeamRep/);
  assert.equal(list.querySelector('a,button,[role="button"],[role="link"]'),null);
  await select(meeting);
  assert.match(list.textContent,/TeamRep/);
  assert.doesNotMatch(list.textContent,/LobbyFan|Twin/);
  server.status='Waiting';
  await refresh();
  assert.doesNotMatch(list.textContent,/TeamRep/);
  server.blocked=true;
  await refresh();
  assert.equal(list.textContent.trim(),'');
});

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
  assert.ok(find('#door-feed article .reaction-add'));
  assert.equal(find('#door-feed article details button').textContent,'Delete message');
  assert.equal(find('#door-feed article details button + button'),null);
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

test('Custom profiles and consecutive posts follow the speaker, even with duplicate names',async t=>{
  const {w,find,refresh}=await openDoor(t,'Approved');
  const profileId='bb476051-3b35-4fdb-a2a0-4dedf8cdde1c';
  const messages=['one','one','two'].map((speaker,seq)=>({
    username:'Someone',speaker,profileId:speaker==='one'?profileId:null,
    status:'Waiting',sent:new Date().toISOString(),seq,text:'https://example.org/'+seq
  }));
  const calls=[];
  w.fetch=async (url,opts)=>{
    const {knownProfiles=[]}=JSON.parse(opts.body);
    calls.push(knownProfiles);
    const profiles=knownProfiles.includes(profileId)?{}:{[profileId]:{displayName:'Fox',bio:'Hi',avatar:null}};
    return Response.json({username:'Player',status:'Approved',topic:general,messages,profiles});
  };
  await refresh();
  await refresh();
  assert.deepEqual(calls,[[],[profileId]]);
  assert.equal(w.document.querySelectorAll('article.continued').length,1);
  assert.equal(find('article .view-profile').textContent,'Fox');
  assert.equal(find('article .handle').textContent,'@Someone');
  assert.equal(find('.continued .door-card').href,'https://example.org/1');
  assert.match(find('#participants-list').textContent,/Fox/);
  const modal=find('#door-profile');
  modal.showModal=()=>modal.open=true;
  modal.close=()=>modal.open=false;
  find('.view-profile').click();
  assert.ok(modal.open);
  assert.equal(find('#profile-about').textContent,'Hi');
  assert.ok(find('#profile-fields').hidden);
});

test('Repeated posts leave the unsent draft intact during a server pause',async t=>{
  const {find,input,server,post,refresh}=await openDoor(t,'Waiting');
  server.pause=10;
  await post('Keep this draft');
  assert.equal(input.value,'Keep this draft');
  assert.equal(find('#door-send').disabled,true);
  assert.match(find('#repeat-notice').textContent,/10s/);
  await refresh();
  assert.equal(find('#door-send').disabled,true);
});

test('Guest badges use the person icon and private chat stays locked',async t=>{
  const {find,button,post}=await openDoor(t,'Guest');
  assert.equal(button(meeting).disabled,true);
  await post('Hey there');
  for (const area of ['article','#door-user','#participants-list']) {
    assert.equal(find(area+' .Guest').textContent,'Guest');
    assert.equal(find(area+' .Guest use').getAttribute('href'),'#guest-user');
  }
});

test('Mother replaces the Guest tag without unlocking the private room',async t=>{
  const {find,button,server,post,refresh}=await openDoor(t,'Guest');
  await post('Hello');
  server.specialRoles={self:{label:'Mother',icon:'heart'}};
  await refresh();
  for (const area of ['article','#door-user','#participants-list']) {
    assert.equal(find(area+' .badge.sword-tag.Special').textContent,'Mother');
    assert.equal(find(area+' .Special use').getAttribute('href'),'#tag-heart');
    assert.equal(find(area+' .Guest'),null);
  }
  assert.equal(button(meeting).disabled,true);
  server.specialRoles={};
  await refresh();
  assert.equal(find('article .Guest').textContent,'Guest');
});

test('Waiting text only, then Guest media without a reload',async t=>{
  const {find,server,post,requests,refresh}=await openDoor(t,'Waiting');
  assert.equal(find('#add-image').hidden,true);
  assert.equal(find('#gif-toggle').disabled,true);
  for (const text of ['https://example.com','www.site.net','try discord.gg/test','youtu.be/abc']) {
    await post(text);
    assert.match(find('#image-notice').textContent,/text only/);
  }
  assert.ok(requests.every(r=>r.op==='read'));
  await post('meet at 3.30');
  assert.equal(requests.at(-1).op,'send');
  server.status='Guest';
  await refresh();
  assert.equal(find('#add-image').hidden,false);
  assert.equal(find('#gif-toggle').disabled,false);
  assert.equal(find('#image-file').hidden,true);
  await post('https://example.org');
  assert.equal(requests.at(-1).text,'https://example.org');
});

test('Hanahx can join voice from General without opening private text',async t=>{
  const ops=[];
  const track={readyState:'live',stop(){this.readyState='ended';}};
  const {find,server,refresh,button,select}=await openDoor(t,'Approved',w=>{
    w.RTCPeerConnection=class {};
    w.navigator.mediaDevices={getUserMedia:async()=>({getAudioTracks:()=>[track],getTracks:()=>[track]})};
    const chat=w.fetch;
    w.fetch=async(url,opts)=>{
      if (!url.endsWith('/voice')) return chat(url,opts);
      ops.push(JSON.parse(opts.body).op);
      return Response.json({call:'abc',peers:[]});
    };
  });
  server.specialRoles={self:{label:'Mother',icon:'heart',section:'hanah',voiceFromGeneral:true}};
  server.voiceEnabled=true;
  await refresh();
  assert.equal(button(meeting).disabled,true);
  await select('rules');
  find('#voice-room').click();
  await tick();
  assert.equal(find('#door-title').textContent,'@general');
  assert.equal(find('#voice-panel').hidden,false);
  await find('#voice-join').onclick();
  assert.deepEqual(ops,['join']);
  server.voiceEnabled=false;
  await refresh();
  assert.equal(track.readyState,'ended');
  assert.equal(find('#voice-panel').hidden,true);
});

test('Other Hanah role holders cannot enter Meeting-corridor',async t=>{
  const {find,server,post,speak,button,select}=await openDoor(t,'Approved');
  server.voiceEnabled=true;
  server.specialRoles={self:{label:'Mother',icon:'heart',section:'hanah'}};
  speak(general,'Other','Guest','hello');
  await post('hi');
  assert.equal(find('#participants-list .hanah-section').textContent,'hanah — 1');
  assert.equal(find('.hanah-section + ul .Special').textContent,'Mother');
  assert.equal(find('#participants-list .Guest').textContent,'Guest');
  assert.equal(find('#participants-list').querySelectorAll('li').length,2);
  assert.equal(button(meeting).disabled,true);
  await select(meeting);
  assert.equal(find('#door-title').textContent,'@general');
  assert.equal(find('#voice-panel').hidden,true);
});

test('Presence switches without a new post and fails offline',async t=>{
  const {find,server,w,refresh,speak}=await openDoor(t,'Approved');
  speak(general,'Player','Approved','Hello');
  await refresh();
  const dot=find('#participants-list .avatar');
  assert.equal(dot.title,'Offline');
  server.online=['self'];
  await refresh();
  assert.equal(dot.title,'Online');
  assert.ok(find('article .avatar'));
  assert.equal(find('article .avatar[data-speaker]'),null);
  assert.equal(find('article .avatar[data-online]'),null);
  assert.equal(find('#door-user .avatar').dataset.online,'true');
  w.dispatchEvent(new w.Event('offline'));
  assert.equal(dot.title,'Offline');
  server.online=undefined;
  await refresh();
  assert.equal(dot.dataset.online,'false');
});

test('Only visible active pages send presence and activity resumes after idle',async t=>{
  const {window:w}=new JSDOM('',{runScripts:'outside-only',pretendToBeVisual:true});
  t.after(()=>w.close());
  let time=0,user,interval,hidden=false;
  const hits=[];
  w.Date.now=()=>time;
  w.setInterval=fn=>{interval=fn;};
  Object.defineProperty(w.document,'hidden',{get:()=>hidden});
  w.session=async()=>user;
  w.accountHeaders=token=>({'X-Account-Session':token});
  w.accountApi='/api/accounts';
  w.fetch=async (url,opts)=>hits.push([url,opts.headers['X-Account-Session']]);
  w.eval(fs.readFileSync('presence.js','utf8'));
  await tick();
  assert.equal(hits.length,0);
  user={token:'verified',expires:999999};
  time=20000;await interval();
  assert.deepEqual(hits,[['/api/accounts/presence','verified']]);
  hidden=true;time=40000;await interval();
  assert.equal(hits.length,1);
  hidden=false;w.document.dispatchEvent(new w.Event('visibilitychange'));await tick();
  assert.equal(hits.length,2);
  time=350000;await interval();
  assert.equal(hits.length,2);
  w.document.dispatchEvent(new w.Event('pointerdown'));await tick();
  assert.equal(hits.length,3);
});

function notificationBrowser(w,permission='default') {
  const calls={sounds:0,requests:0,alerts:[]};
  w.AudioContext=class {
    state='running';
    currentTime=0;
    createOscillator(){return {frequency:{setValueAtTime(){}},connect(){},start(){calls.sounds++;},stop(){}};}
    createGain(){return {connect(){},gain:{setValueAtTime(){},linearRampToValueAtTime(){},exponentialRampToValueAtTime(){}}};}
  };
  w.Notification=class {
    static permission=permission;
    static async requestPermission(){calls.requests++;this.permission='granted';return this.permission;}
    constructor(title,options){calls.alerts.push({title,options});}
    close(){}
  };
  return calls;
}

test('Door requests permission on opt-in, skips own messages, limits alerts and remembers mute',async t=>{
  let calls;
  const {w,find,speak,post,refresh}=await openDoor(t,'Guest',w=>{calls=notificationBrowser(w);});
  const bell=find('#door-bell');
  assert.equal(find('#alert-offer').hidden,false);
  assert.equal(calls.requests,0);
  find('#alert-enable').click();
  await tick();
  assert.equal(calls.requests,1);
  assert.equal(bell.getAttribute('aria-pressed'),'true');
  await post('My own post');
  assert.equal(calls.sounds,0);
  w.document.hasFocus=()=>false;
  speak(general,'Other','Guest','Private words');
  await refresh();
  assert.equal(calls.sounds,1);
  assert.equal(calls.alerts.length,1);
  assert.ok(!JSON.stringify(calls.alerts).includes('Private words'));
  speak(general,'Other','Guest','More');
  await refresh();
  assert.equal(calls.sounds,1);
  bell.click();
  assert.equal(bell.getAttribute('aria-pressed'),'false');
  assert.equal(w.localStorage.getItem('prestige.door.alerts.ABCD-2345-EFGH-6789'),'off');
  w.Date.now=()=>Date.now()+30000;
  speak(general,'Other','Guest','Muted');
  await refresh();
  assert.equal(calls.alerts.length,1);
  bell.click();
  await refresh();
  assert.equal(calls.alerts.length,1);
  speak(general,'Other','Guest','After unmute');
  await refresh();
  assert.equal(calls.alerts.length,2);
  assert.equal(calls.requests,1);
});

test('Existing permission uses worker alerts without replaying room history',async t=>{
  const alerts=[];
  const {w,find,speak,select,refresh}=await openDoor(t,'Approved',w=>{
    notificationBrowser(w,'granted');
    // The focused page uses an in-app alert instead of a worker notification.
    w.document.hasFocus=()=>false;
    Object.defineProperty(w.navigator,'serviceWorker',{value:{register:async()=>({
      active:true,showNotification:async title=>alerts.push(title)
    })}});
  });
  assert.equal(find('#alert-offer').hidden,true);
  assert.equal(find('#door-bell').getAttribute('aria-pressed'),'true');
  speak(meeting,'Teammate','Approved','Old');
  await select(meeting);
  assert.equal(alerts.length,0);
  speak(meeting,'Teammate','Approved','New');
  await refresh();
  assert.equal(alerts.length,1);
  Object.defineProperty(w.document,'hidden',{value:true});
  const delays=[];
  w.setTimeout=(fn,ms)=>delays.push(ms);
  w.document.dispatchEvent(new w.Event('visibilitychange'));
  assert.ok(delays.includes(15000));
  find('#door-bell').click();
  delays.length=0;
  w.document.dispatchEvent(new w.Event('visibilitychange'));
  assert.deepEqual(delays,[]);
});

test('Blocked notifications and sound-only Safari never request permission without consent',async t=>{
  for (const mode of ['denied','unsupported']) {
    let calls;
    const {find,speak,refresh}=await openDoor(t,'Waiting',w=>{
      calls=notificationBrowser(w,mode);
      if (mode==='unsupported') delete w.Notification;
    });
    assert.equal(find('#alert-enable').textContent,'Use sound');
    find('#alert-enable').click();
    speak(general,'Other','Approved','Hello');
    await refresh();
    assert.equal(calls.requests,0);
    assert.equal(calls.alerts.length,0);
    assert.equal(calls.sounds,1);
  }
});

test('Silent participants remain in their own rooms regardless of chat history',async t=>{
  const {find,server,speak,select,refresh}=await openDoor(t,'Approved');
  const members=[{speaker:'self',username:'Player',status:'Approved'},
    {speaker:'silent',username:'Silent',status:'Approved'},
    {speaker:'guest',username:'Visitor',status:'Guest'}];
  server.participants=members;
  for (let i=0;i<60;i++) speak(general,'Player','Approved','hello '+i);
  await refresh();
  const list=find('#participants-list');
  assert.equal(list.querySelectorAll('li').length,3);
  assert.match(list.textContent,/Silent/);
  assert.equal(find('[data-speaker="silent"]').title,'Offline');
  server.participants=members.slice(0,2);
  await select(meeting);
  assert.equal(list.querySelectorAll('li').length,2);
  assert.match(list.textContent,/Silent/);
  assert.doesNotMatch(list.textContent,/Visitor/);
  assert.equal(find('#voice-panel').hidden,true);
  assert.equal(find('#voice-nav').hidden,true);
  server.status='Guest';
  await refresh();
  assert.equal(find('#voice-panel').hidden,true);
  assert.equal(find('#voice-nav').hidden,true);
});
test('Dropping a picture or animated GIF creates a room-specific preview until Send',async t=>{
  const {w,find,requests,select,post}=await openDoor(t,'Approved');
  w.Image.prototype.decode=async()=>{};
  w.createImageBitmap=async()=>({width:5,height:5,close(){}});
  w.HTMLCanvasElement.prototype.getContext=()=>({fillRect(){},drawImage(){}});
  w.HTMLCanvasElement.prototype.toDataURL=()=> 'data:image/jpeg;base64,AAAA';
  function drag(name,file) {
    const event=new w.Event(name,{bubbles:true,cancelable:true});
    event.dataTransfer={types:['Files'],files:[file]};
    find('#door-compose').dispatchEvent(event);
    assert.ok(event.defaultPrevented);
  }
  drag('dragover');
  assert.equal(find('#image-drop').hidden,false);
  drag('drop',new w.File(['test'],'photo.png',{type:'image/png'}));
  await tick();
  assert.equal(find('#image-drop').hidden,true);
  assert.match(find('#gif-draft img').src,/^data:image\/jpeg/);
  await select(meeting);
  assert.ok(find('#gif-draft').hidden);
  const gif=Buffer.from('47494638396101000100800000000000ffffff21f904000a0000002c000000000100010000020244010021f904000a0000002c00000000010001000002024c01003b','hex');
  drag('drop',new w.File([gif],'animation.gif',{type:'image/gif'}));
  for(let i=0;i<10 && find('#gif-draft').hidden;i++) await tick();
  const url='data:image/gif;base64,'+gif.toString('base64');
  assert.equal(find('#gif-draft img').src,url);
  assert.ok(!requests.some(r=>r.op==='send'));
  await post('Caption');
  const sent=requests.find(r=>r.op==='send');
  assert.equal(sent.image,url);
  assert.equal(sent.text,'Caption');
  assert.equal(sent.topic,meeting);
  await select(general);
  assert.match(find('#gif-draft img').src,/^data:image\/jpeg/);
});

test('The image picker accepts GIFs with missing MIME types and linked images use their source',async t=>{
  const {w,find,requests}=await openDoor(t,'Approved');
  w.Image.prototype.decode=async()=>{};
  const picker=find('#image-file');
  assert.ok(picker.accept.split(',').includes('.gif'));
  let opened=false;
  picker.onclick=()=>{opened=true;};
  find('#add-image').click();
  assert.ok(opened);
  const bytes=Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7','base64');
  Object.defineProperty(picker,'files',{value:[new w.File([bytes],'test.GIF')]});
  picker.dispatchEvent(new w.Event('change'));
  for(let i=0;i<10 && find('#gif-draft').hidden;i++) await tick();
  assert.equal(find('#gif-draft img').src,'data:image/gif;base64,'+bytes.toString('base64'));
  find('#remove-gif').click();
  const drop=new w.Event('drop',{bubbles:true,cancelable:true});
  drop.dataTransfer={types:['text/html','text/uri-list'],getData:type=>type==='text/html'
    ? '<img src="https://media.giphy.com/media/abcde/giphy.gif">' : 'https://example.org/page'};
  find('#door-feed').dispatchEvent(drop);
  assert.ok(drop.defaultPrevented);
  assert.equal(find('#gif-draft img').src,'https://media.giphy.com/media/abcde/giphy.gif');
  assert.ok(!requests.some(r=>r.op==='send'));
});
test('Alt+Delete controls shared voice only for the owner',async t=>{
  const {w,find,server,refresh,select}=await openDoor(t,'Approved');
  assert.equal(find('#door-admin'),null);
  const shortcut=()=>w.document.dispatchEvent(new w.KeyboardEvent('keydown',{altKey:true,key:'Delete'}));
  shortcut();
  await tick();
  assert.ok(!server.voiceEnabled);
  server.owner=true;
  await select(meeting);
  shortcut();
  assert.equal(find('#voice-panel').hidden,true);
  await tick();
  assert.equal(server.voiceEnabled,true);
  assert.equal(find('#door-note').textContent,'Voice chat is on.');
  assert.equal(find('#voice-panel').hidden,false);
  assert.equal(find('#voice-nav').hidden,false);
  shortcut();
  await tick();
  assert.equal(server.voiceEnabled,false);
  assert.equal(find('#voice-panel').hidden,true);
  server.owner=false;
  await refresh();
  shortcut();
  await tick();
  assert.ok(!server.voiceEnabled);
});
