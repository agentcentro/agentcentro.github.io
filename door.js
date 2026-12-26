(async () => {
  const el = id => document.getElementById(id);
  const log = el('messages');
  const compose = el('compose');
  const input = compose.querySelector('input');
  const channels = document.querySelectorAll('nav button');
  const drafts = new Map();
  let room = 'general', key, busy = false, latest = 0;
  let queuedSend = false;
  const reload = () => location.reload();
  if (typeof BroadcastChannel === 'function') {
    const changes = new BroadcastChannel('prestige.login');
    changes.onmessage = reload;
  }
  window.addEventListener('pageshow',event => { if (event.persisted) reload(); });

  function select(channel) {
    queuedSend = false;
    drafts.set(room,input.value);
    room = channel.textContent;
    for (const button of channels) button.setAttribute('aria-pressed',String(channel === button));
    el('room').textContent = room;
    input.placeholder = 'Message #' + room;
    input.value = drafts.get(room) || '';
    latest = 0;
    log.replaceChildren();
    el('error').textContent = '';
    if (key) sync();
  }
  for (const button of channels) button.onclick = () => select(button);
  select(channels[0]);

  async function listAccounts() {
    try {
      const response = await fetch(rosterUrl('members.txt'),{cache:'no-store',signal:AbortSignal.timeout(8000)});
      if (!response.ok) throw Error();
      const names = (await response.text()).split(/\r?\n/).map(line => line.split(' | ')[1]).filter(Boolean);
      el('count').textContent = names.length;
      el('members').replaceChildren(...names.sort().map(name => {
        const item = document.createElement('li');
        item.textContent = name;
        return item;
      }));
    } catch { el('members').textContent = 'Roster unavailable'; }
  }
  listAccounts();
  const user = await savedAccount().catch(() => null);
  if (!user) {
    el('notice').textContent = 'Sign in with your Prestige account to read and send messages.';
    el('signin').hidden = false;
    return;
  }
  el('account').textContent = '@' + user.username;
  const state = await membershipStatus(user).catch(() => null);
  if (state !== 'Accepted') {
    el('notice').textContent = state ? 'Chat is for approved clan members.' : 'Could not check your membership. Refresh to retry.';
    if (state === 'Pending') {
      el('notice').textContent = 'Your application is pending. Chat will open here once you’re approved.';
      watchPending(() => true, async () => {
        const next = await membershipStatus(user).catch(()=>null);
        if (next && next !== 'Pending') reload();
      });
    }
    return;
  }

  if (!user.token) {
    await upgradeAccount(user);
    return;
  }
  key = user.token;

  async function upgradeAccount(member) {
    const profileId = member.profile?.match(/\/users\/(\d+)/)?.[1];
    const notice = el('notice');
    const title = document.querySelector('#gate h3');
    const link = el('profile');
    const code = el('code');
    title.textContent = 'Set up your PIN';
    notice.textContent = 'Checking your Prestige account…';
    el('upgrade').hidden = false;
    link.hidden = true;
    el('retry').onclick = reload;
    async function request(data) {
      return fetch('/api/door/upgrade',{
        method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({id:member.id,...data}),signal:AbortSignal.timeout(10000)
      });
    }
    function stop(status) {
      link.hidden = true;
      code.textContent = '';
      const messages = {
        403:'Your Roblox profile must match your approved clan username.',
        409:'This account already has a PIN. Use it to sign in from your account page.',
        410:'The profile check expired. Try again for a fresh code.',
        429:'Too many requests. Please wait before retrying.'
      };
      notice.textContent = messages[status] || 'Could not reach the Prestige account service. Please try again.';
      el('retry').hidden = status === 409;
    }
    const storage = 'prestige.door.' + member.id;
    async function complete(result,verifiedProfile) {
      const upgraded = await result.json();
      title.textContent = 'Your private PIN';
      link.hidden = true;
      code.textContent = upgraded.pin;
      notice.textContent = (verifiedProfile ? 'Remove the temporary code from Roblox. ' : '') +
        'Save this PIN with your Prestige ID. Never share it or put it on your profile.';
      el('continue').hidden = false;
      el('continue').onclick = reload;
      try {
        await session('put',{...upgraded,sessionKey:member.sessionKey});
        localStorage.removeItem(storage);
        if (typeof BroadcastChannel === 'function') {
          const channel = new BroadcastChannel('prestige.login');
          channel.postMessage('changed');
          channel.close();
        }
      } catch {
        el('error').textContent = 'PIN created. Allow browser storage, then sign in with your ID and PIN.';
        el('continue').onclick = () => location.assign('/account');
      }
    }
    let legacyKey;
    try {
      const bytes = new Uint8Array(JSON.parse(localStorage.getItem(storage)));
      if (bytes.length) {
        const cipher = {name:'AES-GCM',iv:bytes.slice(0,12),additionalData:encoder.encode(storage)};
        legacyKey = new TextDecoder().decode(await crypto.subtle.decrypt(cipher,member.sessionKey,bytes.slice(12)));
      }
    } catch { /* Fall back to a profile check when the old key is unavailable. */ }
    try {
      const start = await request({profileId,legacyKey});
      if (start.status === 201) return await complete(start,false);
      if (!start.ok) return stop(start.status);
      const challenge = await start.json();
      code.textContent = challenge.code;
      link.href = 'https://www.roblox.com/users/'+profileId+'/profile';
      link.hidden = false;
      notice.textContent = 'Add this temporary code to your Roblox About section and save. Door checks automatically for 10 minutes. Only use a code you requested here.';
      async function check() {
        if (document.hidden) return setTimeout(check,6000);
        try {
          const saved = await session('get');
          if (saved?.id !== member.id || saved.token) return reload();
          const result = await request({ticket:challenge.ticket});
          if (result.status === 202 || result.status === 429) return setTimeout(check,6000);
          if (result.status !== 201) return stop(result.status);
          await complete(result,true);
        } catch { stop(); }
      }
      setTimeout(check,6000);
    } catch { stop(); }
  }

  function render(rows) {
    const last = rows.at(-1)?.seq || -1;
    if (latest === last) return;
    const bottom = !latest || log.scrollHeight-log.scrollTop-log.clientHeight < 48;
    latest = last;
    log.replaceChildren(...rows.map(row => {
      const article = document.createElement('article');
      const sender = document.createElement('strong');
      sender.textContent = row.username;
      const time = document.createElement('time');
      const date = new Date(row.sent);
      time.dateTime = date.toISOString();
      time.textContent = date.toLocaleString(undefined,{dateStyle:'short',timeStyle:'short'});
      article.append(sender,time,document.createElement('br'),row.body);
      return article;
    }));
    if (!rows.length) log.textContent = 'No messages yet in #' + room + '.';
    if (bottom) log.scrollTop = log.scrollHeight;
  }

  async function sync(body, token = key) {
    if (busy || !token) return;
    busy = true;
    const selected = room;
    const sending = body !== undefined;
    const submit = compose.querySelector('button');
    if (sending) submit.disabled = true;

    try {
      const saved = await session('get');
      if (saved?.token !== token) return reload();
      const response = await fetch('/api/door/' + selected,{
        method:sending ? 'POST' : 'GET', body,
        headers:{Authorization:'Bearer ' + token,'X-Prestige-ID':user.id},
        signal:AbortSignal.timeout(8000)
      });
      if (response.status === 401 || response.status === 403) {
        key = null;
        log.replaceChildren();
        latest = 0;
        compose.hidden = true;
        el('gate').hidden = false;
        if (response.status === 401) {
          if ((await session('get'))?.token === token) await session('delete');
          return reload();
        }
        el('notice').textContent = 'Chat is for approved clan members.';
        return;
      }
      if (response.status === 429) {
        el('error').textContent = 'Wait a moment before sending again.';
        return;
      }
      if (!response.ok) throw Error();
      const rows = await response.json();
      el('gate').hidden = true;
      compose.hidden = false;
      if (sending && selected === room && input.value === body) input.value = '';
      if (sending && drafts.get(selected) === body) drafts.delete(selected);
      if (selected === room) render(rows);
      el('error').textContent = '';
    } catch {
      el('error').textContent = sending ? 'Send unconfirmed. Check the chat before retrying.' : 'Cannot connect to Door. Check your connection and browser storage.';
    } finally {
      busy = submit.disabled = false;
      if (queuedSend && key && input.value.trim()) {
        queuedSend = false;
        sync(input.value);
      } else if (selected !== room && key) sync();
    }
  }

  compose.onsubmit = event => {
    event.preventDefault();
    if (!input.value.trim() || compose.querySelector('button').disabled) return;
    if (busy) {
      queuedSend = true;
      return;
    }
    sync(input.value);
  };
  input.oninput = () => { queuedSend = false; };
  el('notice').textContent = 'Connecting…';
  sync();
  setInterval(() => { if (key && !document.hidden) sync(); },4000);
  setInterval(() => { if (!document.hidden) listAccounts(); },60000);
})();
