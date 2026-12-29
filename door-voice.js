window.createDoorVoice = function () {
  const find = id=>document.getElementById('voice-'+id);
  const panel=find('panel'), join=find('join'), mic=find('mic'), leave=find('leave');
  const status=find('status'), members=find('members'), play=find('play');
  const supported=!!(window.RTCPeerConnection && navigator.mediaDevices?.getUserMedia);
  let current, token;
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

  function drop(peer) {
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
      call.stream?.getTracks().forEach(track=>track.stop());
      call.peers.forEach(drop);
      call.peers.clear();
      if (call.id) request(call,'leave').catch(()=>{});
    }
    panel.dataset.joined=find('room').dataset.joined='false';
    join.hidden=false;
    mic.hidden=leave.hidden=play.hidden=true;
    status.textContent=message;
    members.textContent='';
  }

  function describe(call) {
    if (call!==current) return;
    const peers=[...call.peers.values()];
    const failed=peers.some(p=>p.failed || p.pc.connectionState==='failed');
    status.textContent=failed ? 'Connection failed. Leave and rejoin to retry.' :
      call.track.enabled ? 'Microphone on' : 'Microphone muted';
    members.textContent=peers.length ? peers.map(p=>'@'+p.name+
      (p.pc.connectionState!=='connected' ? ' (connecting)' : p.muted ? ' (muted)' : '')).join(', ') :
      'You are the first here.';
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
    if (current!==call || !call.peers.has(remote.call)) return;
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
        peer={pc,audio,name:remote.username};
        call.peers.set(remote.call,peer);
        pc.addTrack(call.track,call.stream);
        pc.onconnectionstatechange=()=>describe(call);
        pc.ontrack=event=>{
          if (event.track.kind!=='audio' || call!==current) return;
          audio.srcObject=new MediaStream([event.track]);
          audio.play().catch(()=>{if (call===current) play.hidden=false;});
        };
      }
      peer.muted=remote.muted;
      if ((!peer.started && call.id<remote.call) || (!peer.received && remote.description)) {
        peer.started=true;
        peer.received=!!remote.description;
        negotiate(call,peer,remote).catch(()=>{peer.failed=true;describe(call);});
      }
    }
    describe(call);
  }

  async function poll(call) {
    if (current!==call || call.busy) return;
    clearTimeout(call.timer);
    call.busy=true;
    try {
      const room=await request(call,'poll',{muted:!call.track.enabled});
      if (call!==current) return;
      sync(call,room.peers);
      call.timer=setTimeout(()=>poll(call),2200);
    } catch {
      if (call===current) stop('Voice disconnected. Check your access and rejoin.');
    } finally { call.busy=false; }
  }

  join.onclick=async()=>{
    if (!token || current || panel.hidden || join.disabled) return;
    const call=current={token,peers:new Map()};
    join.hidden=true;
    leave.hidden=false;
    status.textContent='Waiting for microphone access…';
    try {
      const stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true},video:false});
      if (current!==call) {stream.getTracks().forEach(track=>track.stop());return;}
      call.stream=stream;
      call.track=stream.getAudioTracks()[0];
      call.track.enabled=false;
      call.track.onended=()=>{if(current===call) stop('Microphone disconnected.');};
      status.textContent='Connecting to voice…';
      const room=await request(call,'join');
      call.id=room.call;
      if (current!==call) {request(call,'leave').catch(()=>{});return;}
      panel.dataset.joined=find('room').dataset.joined='true';
      mic.hidden=false;
      sync(call,room.peers);
      call.timer=setTimeout(()=>poll(call),2200);
    } catch(error) {
      if (current!==call) return;
      stop(error.status===409 ? 'Already in voice. Leave the other call or retry in 35 seconds.' :
        error.status===403 ? 'Voice access denied.' :
        !call.stream ? 'Allow microphone access and try again.' : 'Could not join voice. Try again.');
    }
  };
  play.onclick=()=>{
    play.hidden=true;
    for (const peer of current.peers.values()) {
      if (peer.audio.srcObject) peer.audio.play().catch(()=>{if(current) play.hidden=false;});
    }
  };
  mic.onclick=()=>{
    if (!current?.id) return;
    current.track.enabled=!current.track.enabled;
    describe(current);
    poll(current);
  };
  leave.onclick=()=>stop();

  function reset() {
    token=null;
    panel.hidden=find('nav').hidden=true;
    stop();
  }
  function access(player,topic,sessionToken) {
    if (player.status!=='Approved') return reset();
    find('nav').hidden=false;
    if (topic!=='meeting-corridor') return;
    token=sessionToken;
    if (panel.hidden || player.muted || join.disabled) {
      stop(player.muted ? 'You are muted in Door.' : supported ? hint : 'Voice needs a browser with microphone access over HTTPS.');
    }
    join.disabled=!supported || player.muted;
    panel.hidden=false;
  }
  return {access,reset};
};
