window.createDoorVoice = function (avatar) {
  const find = id=>document.getElementById('voice-'+id);
  const panel=find('panel'), join=find('join'), mic=find('mic'), leave=find('leave');
  const status=find('status'), members=find('members'), play=find('play');
  const supported=!!(window.RTCPeerConnection && navigator.mediaDevices?.getUserMedia);
  const roster=find('roster');
  let current, token, self, inMeeting=false;
  const people=new Map();
  const hint='Join muted. Peer-to-peer audio may reveal your IP to others in the call.';

  async function request(call,op,values={}) {
    const result=await fetch(accountApi+'/voice',{
      method:'POST',headers:{'X-Account-Session':call.token,'Content-Type':'application/json'},
      body:JSON.stringify({op,call:call.id,...values}),keepalive:op==='leave',
      signal:AbortSignal.timeout(9000)
    });
    if (!result.ok) throw Object.assign(new Error('Voice request failed'),{status:result.status});
    return result.json();
  }

  function monitor(call,person,stream) {
    if (!call.context) return;
    try {
      person.source?.disconnect();
      person.source=call.context.createMediaStreamSource(stream);
      person.meter=call.context.createAnalyser();
      person.meter.fftSize=1024;
      person.samples=new Float32Array(person.meter.fftSize);
      // Read levels locally. Playback remains on the remote audio elements.
      person.source.connect(person.meter);
    } catch { person.meter=null; }
  }

  function measure(call,person) {
    const active=person===call ? call.track.enabled && !call.track.muted :
      !person.muted && person.pc.connectionState==='connected';
    if (active && person.meter && call.context.state==='running' && !document.hidden) {
      person.meter.getFloatTimeDomainData(person.samples);
      let energy=0;
      for (const sample of person.samples) energy+=sample*sample;
      if (energy/person.samples.length>0.0004) person.until=Date.now()+260;
    } else person.until=0;
    const speaking=person.until>Date.now();
    for (const row of person.rows || []) {
      if (row.dataset.speaking!==String(speaking)) {
        row.dataset.speaking=String(speaking);
        row.setAttribute('aria-label',row.title+(speaking?', speaking':''));
      }
    }
  }

  function showPerson(call,person) {
    const local=person===call;
    const user=local ? self : person;
    const custom=people.get(user.speaker);
    const name=custom?.displayName || user.username;
    const state=!local && person.pc.connectionState!=='connected' ? 'Connecting' :
      (local ? !call.track.enabled : person.muted) ? 'Muted' : '';
    if (!person.rows) {
      person.rows=[roster,members].map(list=>{
        const row=document.createElement('li');
        row.className='voice-person';
        list.append(row);
        return row;
      });
    }
    if (person.picture!==custom?.avatar || person.label!==name || person.state!==state) {
      person.picture=custom?.avatar;
      person.label=name;
      person.state=state;
      for (const row of person.rows) {
        const label=document.createElement('span'), detail=document.createElement('em');
        label.textContent=name+(local?' (you)':'');
        detail.textContent=state;
        row.title='@'+user.username+(state?' · '+state:'');
        row.replaceChildren(avatar(user.username,person.picture),label,detail);
        delete row.dataset.speaking;
      }
      measure(call,person);
    }
  }

  function drop(peer) {
    peer.source?.disconnect();
    peer.rows?.forEach(row=>row.remove());
    peer.pc.ontrack=peer.pc.onconnectionstatechange=null;
    peer.pc.close();
    peer.audio.srcObject=null;
    peer.audio.remove();
  }

  function stop(message=hint) {
    const call=current;
    current=null;
    if (call) {
      clearTimeout(call.timer);
      clearInterval(call.meters);
      call.source?.disconnect();
      call.context?.close().catch(()=>{});
      call.stream?.getTracks().forEach(track=>track.stop());
      call.peers.forEach(drop);
      call.peers.clear();
      if (call.id) request(call,'leave').catch(()=>{});
    }
    panel.dataset.joined=find('room').dataset.joined='false';
    if (!inMeeting) panel.hidden=true;
    join.hidden=false;
    mic.hidden=leave.hidden=play.hidden=true;
    status.textContent=message;
    members.textContent='';
    roster.textContent='';
  }

  function describe(call) {
    if (call!==current) return;
    const peers=[...call.peers.values()];
    status.textContent=call.retry || peers.some(p=>p.failed) ? 'Reconnecting to voice…' :
      call.track.enabled ? 'Microphone on' : 'Microphone muted';
    showPerson(call,call);
    for (const peer of peers) showPerson(call,peer);
    mic.textContent=call.track.enabled ? 'Mute' : 'Unmute';
  }

  // Lower call UUID offers. Send one complete audio description per direction.
  async function negotiate(call,peer,remote) {
    const pc=peer.pc;
    if (remote.description) await pc.setRemoteDescription(remote.description);
    if (remote.description?.type==='answer') return;
    await pc.setLocalDescription(remote.description ? await pc.createAnswer() : await pc.createOffer());
    if (pc.iceGatheringState!=='complete') {
      await new Promise(resolve=>{
        const timer=setTimeout(done,5000);
        function done() {
          clearTimeout(timer);
          pc.onicegatheringstatechange=null;
          resolve();
        }
        pc.onicegatheringstatechange=()=>{if(pc.iceGatheringState==='complete') done();};
      });
    }
    if (current!==call || call.peers.get(remote.call)!==peer) return;
    await request(call,'signal',{to:remote.call,description:pc.localDescription});
  }

  function sync(call,rows) {
    for (const [id,peer] of call.peers) {
      if (!rows.some(row=>row.call===id)) {
        call.peers.delete(id);
        drop(peer);
      }
    }
    for (const remote of rows) {
      let peer=call.peers.get(remote.call);
      if (!peer) {
        const pc=new RTCPeerConnection({iceServers:[{urls:'stun:stun.l.google.com:19302'}]});
        const audio=document.createElement('audio');
        audio.autoplay=true;
        audio.hidden=true;
        panel.append(audio);
        peer={pc,audio,username:remote.username,speaker:remote.speaker,startedAt:Date.now()};
        call.peers.set(remote.call,peer);
        pc.addTrack(call.track,call.stream);
        pc.onconnectionstatechange=()=>{
          if (pc.connectionState==='connected') peer.failed=0;
          else if (['disconnected','failed'].includes(pc.connectionState)) peer.failed ||= Date.now();
          describe(call);
        };
        pc.ontrack=event=>{
          if (event.track.kind!=='audio' || call!==current) return;
          audio.srcObject=new MediaStream([event.track]);
          monitor(call,peer,audio.srcObject);
          audio.play().catch(()=>{if (call===current) play.hidden=false;});
        };
      }
      peer.muted=remote.muted;
      if ((!peer.started && call.id<remote.call) || (!peer.received && remote.description)) {
        peer.started=true;
        peer.received=!!remote.description;
        negotiate(call,peer,remote).catch(()=>{peer.failed=Date.now();describe(call);});
      }
    }
    describe(call);
  }

  function schedule(call,delay) {
    clearTimeout(call.timer);
    call.timer=setTimeout(()=>poll(call),delay);
  }

  function detach(call) {
    call.track.enabled=false;
    call.peers.forEach(drop);
    call.peers.clear();
    call.id=null;
    call.retry=1;
    mic.hidden=play.hidden=true;
    describe(call);
  }

  async function poll(call) {
    if (current!==call || call.busy || !call.track) return;
    if (!call.id && document.hidden) return;
    clearTimeout(call.timer);
    call.busy=true;
    try {
      if (call.track.readyState==='ended') {
        if (document.hidden) return;
        // The OS released capture. Only restore an existing call, always muted.
        const stream=await capture();
        if (call!==current) {stream.getTracks().forEach(track=>track.stop());return;}
        attach(call,stream);
        if (call.id) {
          const leaving=request(call,'leave').catch(()=>{});
          detach(call);
          await leaving;
          if (call!==current) return;
        }
      }
      const room=call.id ? await request(call,'poll',{muted:!call.track.enabled}) :
        await request(call,'join');
      if (call!==current) {
        if (!call.id && room.call) request({...call,id:room.call},'leave').catch(()=>{});
        return;
      }
      call.id=room.call;
      call.joined=true;
      call.retry=0;
      panel.dataset.joined=find('room').dataset.joined='true';
      mic.hidden=false;
      sync(call,room.peers);
      // Signalling descriptions are immutable per call. Rotate a dead connection
      // only after giving ICE time to recover from a Wi-Fi/cellular handoff.
      const now=Date.now();
      const stalled=[...call.peers.values()].some(peer=>
        peer.failed ? now-peer.failed>12000 :
        peer.pc.connectionState!=='connected' && now-peer.startedAt>30000);
      if (stalled && !document.hidden && (!call.lastRepair || now-call.lastRepair>60000)) {
        call.lastRepair=now;
        const leaving=request(call,'leave').catch(()=>{});
        detach(call);
        await leaving;
      }
    } catch(error) {
      if (call!==current) return;
      if (error.status===401 || error.status===403) return stop('Voice access is no longer available.');
      if (error.status===409 && !call.joined && !call.retry) return stop('Already in voice on another device.');
      if (error.status===410) detach(call);
      else if (error.name==='NotAllowedError' || error.name==='NotFoundError') return stop('Allow microphone access and try again.');
      else if (error.status===400) return stop('Could not connect to voice. Try again.');
      else {
        call.retry=Math.min((call.retry || 0)+1,5);
        describe(call);
      }
    } finally {
      call.busy=false;
      if (call===current && (call.id || !document.hidden)) {
        schedule(call,call.wake ? 0 : call.retry ? Math.min(1000*2**(call.retry-1),10000) : 2200);
        call.wake=false;
      }
    }
  }

  function capture() {
    return navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true},video:false});
  }
  function attach(call,stream) {
    call.stream=stream;
    const track=call.track=stream.getAudioTracks()[0];
    track.enabled=false;
    monitor(call,call,stream);
    track.onended=()=>{
      if(current!==call || call.track!==track) return;
      track.enabled=false;
      status.textContent='Microphone paused. Reconnecting…';
      if (!document.hidden) poll(call);
    };
  }

  function resume() {
    const call=current;
    if (!call?.track || document.hidden) return;
    call.context?.resume().catch(()=>{});
    for (const {audio} of call.peers.values()) {
      if (audio.srcObject && audio.paused) audio.play().catch(()=>{if(current===call) play.hidden=false;});
    }
    if (call.busy) call.wake=true;
    else poll(call);
  }
  document.addEventListener('visibilitychange',resume);
  window.addEventListener('pageshow',event=>{ if (event.persisted) resume(); });
  window.addEventListener('online',resume);

  join.onclick=async()=>{
    if (!token || current || panel.hidden || join.disabled) return;
    const call=current={token,peers:new Map()};
    join.hidden=true;
    leave.hidden=false;
    status.textContent='Waiting for microphone access…';
    const Context=window.AudioContext || window.webkitAudioContext;
    try { if (Context) call.context=new Context(); } catch { /* Audio still works without meters. */ }
    try {
      const stream=await capture();
      if (current!==call) {stream.getTracks().forEach(track=>track.stop());return;}
      attach(call,stream);
      call.meters=setInterval(()=>{
        if (current!==call) return;
        measure(call,call);
        call.peers.forEach(peer=>measure(call,peer));
      },80);
      status.textContent='Connecting to voice…';
      await poll(call);
    } catch {
      if (current===call) stop('Allow microphone access and try again.');
    }
  };
  play.onclick=()=>{
    current?.context?.resume().catch(()=>{});
    play.hidden=true;
    for (const peer of current.peers.values()) {
      if (peer.audio.srcObject) peer.audio.play().catch(()=>{if(current) play.hidden=false;});
    }
  };
  mic.onclick=()=>{
    if (!current?.id) return;
    current.context?.resume().catch(()=>{});
    current.track.enabled=!current.track.enabled;
    describe(current);
    poll(current);
  };
  leave.onclick=()=>stop();

  function selectTopic(topic) {
    inMeeting=topic==='meeting-corridor' || (topic==='general' && self?.specialRole?.voiceFromGeneral===true);
    if (!inMeeting && !current) panel.hidden=true;
  }
  function reset() {
    token=null;
    self=null;
    inMeeting=false;
    people.clear();
    panel.hidden=find('nav').hidden=true;
    stop();
  }
  function access(player,topic,sessionToken,participants=[],profiles) {
    if (player.status!=='Approved') return reset();
    self=player;
    selectTopic(topic);
    find('nav').hidden=false;
    if (!inMeeting && !current) return;
    token=sessionToken;
    people.clear();
    for (const person of [...participants,player]) {
      if (person.speaker) people.set(person.speaker,profiles.get(person.profileId));
    }
    if (player.muted || (!current && (panel.hidden || join.disabled))) {
      stop(player.muted ? 'You are muted in Door.' : supported ? hint : 'Voice needs a browser with microphone access over HTTPS.');
    }
    join.disabled=!supported || player.muted;
    panel.hidden=!inMeeting && !current;
    if (current?.id) describe(current);
  }
  return {access,reset,selectTopic};
};
