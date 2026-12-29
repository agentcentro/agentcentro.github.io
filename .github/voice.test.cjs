const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {JSDOM}=require('jsdom');
const tick=()=>new Promise(resolve=>setImmediate(resolve));

function room(t,page='door') {
  const {window:w}=new JSDOM(fs.readFileSync(page+'.html','utf8'),{runScripts:'outside-only',pretendToBeVisual:true});
  t.after(()=>w.close());
  const find=selector=>w.document.querySelector(selector);
  const actions=[], tracks=[], peers=[];
  let measure,timer,hidden=false;
  Object.defineProperty(w.document,'hidden',{get:()=>hidden});
  w.setInterval=fn=>{measure=fn;};
  w.setTimeout=fn=>{timer=fn;};
  w.clearTimeout=()=>{timer=null;};
  const stream=track=>({getAudioTracks:()=>[track],getTracks:()=>[track]});
  w.navigator.mediaDevices={getUserMedia:async()=>{
    const track={kind:'audio',level:0,readyState:'live',stop(){this.readyState='ended';}};
    tracks.push(track);
    return stream(track);
  }};
  w.MediaStream=class {constructor([track]){return stream(track);}};
  w.RTCPeerConnection=class {
    constructor(){this.connectionState='connected';peers.push(this);}
    addTrack(){}
    close(){this.connectionState='closed';}
  };
  w.HTMLMediaElement.prototype.play=async()=>{};
  w.AudioContext=class {
    state='running';
    async resume(){}
    async close(){}
    createMediaStreamSource(stream) {
      return {connect(meter){meter.track=stream.getAudioTracks()[0];},disconnect(){}};
    }
    createAnalyser(){return {getFloatTimeDomainData(samples){samples.fill(this.track.level);}};}
  };
  const remote={username:'Guest1',speaker:'other',profileId:'r',call:'a',muted:false};
  const server={status:200};
  w.accountApi='/api/accounts';
  w.fetch=async(url,opts)=>{
    const {op}=JSON.parse(opts.body);
    actions.push(op);
    if(server.status!==200 && op!=='leave')return new Response(null,{status:server.status});
    return Response.json({call:'b',peers:[remote]});
  };
  w.eval(fs.readFileSync('door-voice.js','utf8'));
  const voice=w.createDoorVoice((name,image)=>{
    const img=w.document.createElement('img');
    img.className='avatar';
    img.alt=name;
    img.src=image;
    return img;
  });
  const player={status:'Approved',username:'Player',profileId:'p',speaker:'local'};
  voice.access(player,'meeting-corridor','token',[remote],new Map([
    ['p',{avatar:'me.jpg',displayName:'Me'}],['r',{avatar:'friend.jpg',displayName:'Friend'}]
  ]));
  return {find,actions,tracks,peers,server,remote,voice,w,
    measure:()=>measure(),poll:()=>timer(),
    visible:async visible=>{hidden=!visible;w.document.dispatchEvent(new w.Event('visibilitychange'));await tick();}
  };
}

for(const page of ['door','doordev']) test(page+' shows both profiles and highlights only audible speakers',async t=>{
  const r=room(t,page);
  await r.find('#voice-join').onclick();
  const self=r.find('#voice-roster li:first-child'),peer=r.find('#voice-roster li:last-child');
  assert.match(self.textContent,/Me \(you\)/);
  assert.match(peer.textContent,/Friend/);
  assert.equal(peer.querySelector('img').src,'friend.jpg');
  r.tracks[0].level=.1;
  r.measure();
  assert.equal(self.dataset.speaking,'false');
  r.find('#voice-mic').click();
  await tick();
  r.measure();
  assert.equal(self.dataset.speaking,'true');
  assert.equal(peer.dataset.speaking,'false');
  r.peers[0].ontrack({track:{kind:'audio',level:.1}});
  r.measure();
  assert.equal(peer.dataset.speaking,'true');
  r.remote.muted=true;
  await r.poll();
  assert.equal(peer.dataset.speaking,'false');
  r.find('#voice-leave').click();
  assert.equal(r.find('#voice-roster').children.length,0);
  assert.equal(r.tracks[0].readyState,'ended');
});

test('Mobile suspension retries a failed poll, rejoins muted after expiry and respects Leave',async t=>{
  const r=room(t);
  await r.find('#voice-join').onclick();
  await r.visible(false);
  r.server.status=503;
  await r.poll();
  assert.equal(r.tracks[0].readyState,'live');
  assert.ok(!r.actions.includes('leave'));
  r.server.status=410;
  await r.visible(true);
  r.server.status=200;
  await r.poll();
  assert.equal(r.tracks[0].enabled,false);
  assert.equal(r.actions.filter(op=>op==='join').length,2);
  assert.equal(r.find('#voice-panel').dataset.joined,'true');
  r.find('#voice-leave').click();
  await r.visible(true);
  assert.equal(r.actions.at(-1),'leave');
});

test('OS release restores muted capture on return and permission denial ends the call',async t=>{
  const r=room(t);
  await r.find('#voice-join').onclick();
  await r.visible(false);
  r.tracks[0].stop();
  r.tracks[0].onended();
  assert.equal(r.tracks.length,1);
  await r.visible(true);
  assert.equal(r.tracks.length,2);
  assert.equal(r.tracks[1].enabled,false);
  r.server.status=403;
  await r.poll();
  assert.equal(r.tracks[1].readyState,'ended');
  assert.equal(r.find('#voice-panel').dataset.joined,'false');
});
