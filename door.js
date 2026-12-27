(() => {
  const find = selector => document.querySelector(selector);
  const room = find('#door');
  const feed = find('#door-feed');
  const note = find('#door-note');
  const reveal = find('#door-reveal');
  const recovery = find('#door-recovery');
  const code = find('#door-code');
  const controls = find('#door-controls');
  const form = find('#door-compose');
  const input = form.querySelector('input');
  let token, request, timer, snapshot;
  let guest, registering, rejectedToken;
  const blockedKey = 'prestige.door.blocked';

  function hidePin() {
    recovery.hidden = true;
    code.textContent = '';
    reveal.setAttribute('aria-expanded','false');
  }

  // A guest is independent of the clan application. Keep its recovery PIN
  // encrypted with a non-exportable browser key, never in the chat feed.
  async function sealPin(id,pin) {
    const key = await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const encode = value => new TextEncoder().encode(value);
    const data = await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:encode(id)},key,encode(pin));
    return {key,iv,data};
  }

  async function guestPin(player) {
    const {key,iv,data} = player.key;
    const raw = await crypto.subtle.decrypt({
      name:'AES-GCM',iv,additionalData:new TextEncoder().encode(player.id)
    },key,data);
    return new TextDecoder().decode(raw);
  }

  reveal.onclick = async () => {
    if (!recovery.hidden) return hidePin();
    const player = guest;
    try {
      const pin = await guestPin(player);
      if (player.token !== token || !room.open || document.hidden) return;
      code.textContent = player.id+'  ·  '+pin;
      recovery.hidden = false;
      reveal.setAttribute('aria-expanded','true');
    } catch { note.textContent = 'Could not show the guest PIN on this device.'; }
  };

  async function getGuest(staleToken) {
    if (registering) return registering;
    async function open() {
      const saved = await session('get',null,'door').catch(()=>null) || guest;
      if (saved && saved.expires>Date.now() && saved.token!==staleToken) return saved;
      const user = saved
        ? await pinRequest('login',{id:saved.id,pin:await guestPin(saved)})
        : await pinRequest('guest',{});
      const key = saved?.key || await sealPin(user.id,user.pin);
      const player = {id:user.id,username:user.username,token:user.token,expires:user.expires,key};
      await session('put',{...player,sessionKey:key},'door').catch(()=>{});
      return player;
    }
    registering = navigator.locks ? navigator.locks.request('prestige.door',open) : open();
    try { return await registering; } finally { registering = null; }
  }

  function denied() {
    reset();
    note.textContent = 'This account cannot access Door.';
  }

  function reset() {
    clearTimeout(timer);
    request?.abort();
    request = token = snapshot = null;
    feed.replaceChildren();
    input.value = note.textContent = '';
    controls.hidden = reveal.hidden = true;
    hidePin();
  }

  function identity(player) {
    const row = document.createElement('div');
    const name = document.createElement('strong');
    name.textContent = player.username;
    const tag = document.createElement('span');
    tag.textContent = tag.className = player.status;
    row.append(name,tag);
    return row;
  }

  function render(data, sent) {
    controls.hidden = false;
    reveal.hidden = guest?.token !== token;
    find('#door-user').replaceChildren(identity(data));
    const next = JSON.stringify(data.messages);
    if (snapshot === next) return;
    const follow = sent || !snapshot || feed.scrollHeight-feed.scrollTop-feed.clientHeight<60;
    snapshot = next;
    const posts = data.messages.map(message => {
      const post = document.createElement('article');
      const row = identity(message);
      const time = document.createElement('time');
      time.dateTime = message.sent;
      time.textContent = new Date(message.sent).toLocaleTimeString([], {hour:'numeric',minute:'2-digit'});
      row.append(time);
      const body = document.createElement('p');
      body.textContent = message.text;
      post.append(row,body);
      if (data.moderator && message.id !== '3EPE-A88B-HUHY-2JP2') {
        for (const label of ['Reject','Ban']) {
          const button = document.createElement('button');
          button.textContent = label;
          button.onclick = () => {
            if (confirm(label+' '+message.username+' ('+message.id+')? This blocks reading and posting in Door and hides their messages.')) {
              update({op:label.toLowerCase(),target:message.id});
            }
          };
          post.append(button);
        }
      }
      return post;
    });
    feed.replaceChildren(...posts);
    if (follow) feed.scrollTop = feed.scrollHeight;
  }

  async function update(payload={op:'read'}) {
    if (!room.open) return;
    if (request) {
      if (payload.op==='read' || !request.poll) return;
      request.abort();
    }
    clearTimeout(timer);
    const task = request = new AbortController();
    task.poll = payload.op==='read';
    const timeout = setTimeout(()=>task.abort(),12000);
    try {
      const user = await session('get').catch(()=>null);
      if (task!==request) return;
      let player = user;
      if (!user?.token || user.expires<=Date.now() || user.token===rejectedToken) {
        // Never create a guest in response to an access denial, even after logout.
        let blocked = false;
        try { blocked = !!localStorage.getItem(blockedKey); } catch {}
        if (blocked) return denied();
        if (!guest || guest.expires<=Date.now()) guest = await getGuest();
        player = guest;
      }
      if (task!==request) return;
      if (token && token!==player.token) {
        reset();
        return update();
      }
      token = player.token;
      const response = await fetch(accountApi+'/door',{
        method:'POST',headers:{...accountHeaders(token,player.id),'Content-Type':'application/json'},
        body:JSON.stringify(payload),signal:task.signal
      });
      if (task!==request) return;
      if (response.status===403) {
        try { localStorage.setItem(blockedKey,player.id); } catch {}
        return denied();
      }
      if (response.status===401) {
        if (player===guest) {
          guest = await getGuest(token);
          if (task!==request) return;
          if (guest.token===token) throw Error('Guest session unavailable');
        } else rejectedToken = token;
        reset();
        return update();
      }
      if (response.status===429) {
        note.textContent = 'Wait two seconds between messages.';
        return;
      }
      if (!response.ok) throw Error();
      const data = await response.json();
      if (task!==request) return;
      render(data,payload.op==='send');
      if (payload.op==='send' && input.value===payload.text) input.value='';
      note.textContent = data.messages.length ? '' : 'The basement is quiet. Say hello.';
    } catch {
      if (task===request) {
        note.textContent = task.poll ? 'Can’t connect to Door. Retrying…' : 'Couldn’t confirm that action. Check the chat before trying again.';
      }
    } finally {
      clearTimeout(timeout);
      if (task===request) {
        request = null;
        if (!document.hidden) timer = setTimeout(()=>update(),3500);
      }
    }
  }

  find('#enter-door').onclick = () => {
    room.showModal();
    note.textContent = 'Connecting…';
    update();
  };
  if (window.location.hash === '#door') {
    find('#enter-door').click();
    history.replaceState(history.state,'',location.pathname+location.search);
  }
  find('#leave-door').onclick = () => room.close();
  room.onclose = reset;
  form.onsubmit = event => {
    event.preventDefault();
    if (input.value.trim()) update({op:'send',text:input.value});
  };
  window.addEventListener('focus',()=>update());
  window.addEventListener('pagehide',reset);
  document.addEventListener('visibilitychange',()=>{
    if (document.hidden) { clearTimeout(timer); hidePin(); }
    else update();
  });
  if (typeof BroadcastChannel==='function') {
    const changes = new BroadcastChannel('prestige.login');
    changes.onmessage = () => { reset(); update(); };
  }
})();
