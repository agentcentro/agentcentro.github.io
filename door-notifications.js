window.createDoorNotifications = function (onChange) {
  const find = selector => document.querySelector(selector);
  const bell = find('#door-bell');
  const offer = find('#alert-offer');
  const enable = find('#alert-enable');
  const feedback = find('#alert-feedback');
  const Audio = window.AudioContext || window.webkitAudioContext;
  const tag = 'prestige-door';
  let key, preference, audio, worker, banner, timeout, lastAlert = 0;
  let activeTopic, latest, generation = 0;

  function read(name) {
    try { return localStorage.getItem(name); } catch { return null; }
  }
  function write(name,value) {
    try { localStorage.setItem(name,value); } catch { /* Keep this tab's setting. */ }
  }
  function permission() {
    return window.Notification?.permission || 'unsupported';
  }
  function enabled() {
    return !!key && (preference==='sound' || (preference!=='off' && permission()==='granted'));
  }
  function tell(text) {
    clearTimeout(timeout);
    feedback.textContent = text;
    feedback.hidden = !text;
    if (text) timeout = setTimeout(()=>{feedback.hidden=true;},5500);
  }

  // Resume audio from a user gesture, including Safari's first interaction after reload.
  function unlock() {
    if (!Audio) return;
    try {
      if (!audio || audio.state==='closed') audio = new Audio();
      if (audio.state!=='running') audio.resume().catch(()=>{});
    } catch { /* System alerts can still work without Web Audio. */ }
  }
  function ping() {
    if (audio?.state!=='running') return false;
    const now = audio.currentTime;
    const tone = audio.createOscillator();
    const volume = audio.createGain();
    tone.frequency.setValueAtTime(880,now);
    volume.gain.setValueAtTime(0,now);
    volume.gain.linearRampToValueAtTime(0.09,now+0.012);
    volume.gain.exponentialRampToValueAtTime(0.0001,now+0.32);
    tone.connect(volume);
    volume.connect(audio.destination);
    tone.start(now);
    tone.stop(now+0.33);
    return true;
  }
  for (const event of ['pointerdown','keydown','touchend']) {
    document.addEventListener(event,()=>{ if (enabled()) unlock(); },{passive:true});
  }

  function prepareWorker() {
    if (!worker && navigator.serviceWorker?.register) {
      worker = navigator.serviceWorker.register('/door-worker.js',{scope:'/door'})
        .catch(()=>{ worker=null; return null; });
    }
    return worker;
  }
  function closeAlerts() {
    banner?.close();
    banner = null;
    worker?.then(reg=>reg?.getNotifications?.({tag})).then(items=>items?.forEach(n=>n.close())).catch(()=>{});
  }
  async function notify() {
    const version = generation;
    const sounded = ping();
    if (!document.hidden && document.hasFocus()) {
      if (!sounded) tell('New message in Door.');
      return;
    }
    if (preference==='sound' || permission()!=='granted') return;
    const title = 'New message in Door';
    const options = {tag,icon:'/assets/prestige-tab-32.png',silent:sounded};
    const reg = await prepareWorker();
    if (!enabled() || generation!==version) return;
    try {
      if (reg?.active && reg.showNotification) {
        await reg.showNotification(title,options);
        return;
      }
    } catch { /* Try the desktop constructor. */ }
    try {
      banner = new Notification(title,options);
      banner.onclick = () => { window.focus(); banner?.close(); };
    } catch { /* Some mobile browsers require an active service worker. */ }
  }

  function paint(ask=false) {
    const on = enabled();
    bell.hidden = !key;
    bell.setAttribute('aria-pressed',String(on));
    bell.title = on ? 'Mute chat notifications' : 'Turn on chat notifications';
    bell.setAttribute('aria-label',bell.title);
    if (on && preference!=='sound') prepareWorker();
    offer.hidden = !key || on || !ask;
    if (offer.hidden) return;
    const state = permission();
    const soundOnly = state==='denied' || state==='unsupported';
    find('#alert-question').textContent = soundOnly ? 'Turn on chat sounds?' : 'Turn on chat notifications?';
    let hint = 'Get occasional alerts for new messages in this channel while Door is open.';
    if (state==='denied') hint = 'Notifications are blocked. Allow them in site settings or use sound while Door is open.';
    if (state==='unsupported') {
      hint = 'Use sound while Door is open.';
      if (/iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform==='MacIntel' && navigator.maxTouchPoints>1))
        hint += ' For system alerts, add Door to your Home Screen in Safari and open it there.';
    }
    find('#alert-hint').textContent = hint;
    enable.hidden = soundOnly && !Audio;
    enable.textContent = soundOnly ? 'Use sound' : 'Turn on';
  }
  function choose(value) {
    generation++;
    preference = value;
    write(key,value);
    paint();
    if (!enabled()) closeAlerts();
    tell(value==='off' ? 'Chat notifications muted.' : value==='sound' ? 'Chat sounds on.' : 'Chat notifications on.');
    onChange();
  }
  async function turnOn() {
    const version = generation;
    unlock();
    if (['denied','unsupported'].includes(permission())) return choose('sound');
    if (permission()==='default') {
      enable.disabled = bell.disabled = true;
      try {
        await Notification.requestPermission();
      } catch { /* Offer sound if permission is unavailable. */ }
      finally { enable.disabled = bell.disabled = false; }
    }
    if (version!==generation || !key) return;
    if (permission()==='granted') choose('on');
    else if (permission()==='denied') paint(true);
    else choose('off');
  }
  enable.onclick = turnOn;
  find('#alert-dismiss').onclick = ()=>choose('off');
  bell.onclick = () => {
    if (enabled()) return choose('off');
    if (permission()==='granted' || permission()==='default') return turnOn();
    if (permission()==='unsupported' && Audio) return turnOn();
    paint(true);
    if (find('#sidebar-toggle').getAttribute('aria-expanded')==='true') find('#close-sidebar').click();
  };
  window.addEventListener('storage',event=>{
    if (!key || event.key!==key) return;
    preference = read(key);
    generation++;
    paint();
    if (!enabled()) closeAlerts();
    onChange();
  });
  window.addEventListener('focus',()=>{
    if (!key) return;
    closeAlerts();
    paint(!offer.hidden || (preference!=='off' && !enabled()));
  });

  function reset() {
    generation++;
    key = preference = activeTopic = latest = null;
    lastAlert = 0;
    closeAlerts();
    paint();
    tell('');
  }
  function receive(data,id) {
    const nextKey = 'prestige.door.alerts.'+id;
    if (nextKey!==key) {
      key = nextKey;
      preference = read(key);
      paint(preference!=='off' && !document.hidden);
    }
    // A first snapshot or room change is history, even if messages are recent.
    const first = activeTopic!==data.topic;
    activeTopic = data.topic;
    if (first) latest = 0;
    const incoming = data.messages.some(m=>m.seq>latest && !m.mine && (!m.speaker || m.speaker!==data.speaker));
    for (const m of data.messages) latest = Math.max(latest,m.seq);
    if (first || !incoming || !enabled()) return;
    const now = Date.now();
    const stamp = key+'.last';
    if (now-Math.max(lastAlert,Number(read(stamp)) || 0)<20000) return;
    lastAlert = now;
    write(stamp,String(now));
    notify().catch(()=>{});
  }
  return {enabled,receive,reset};
};
