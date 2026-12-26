(async () => {
  const el = id => document.getElementById(id);
  const log = el('messages');
  const compose = el('compose');
  const input = compose.querySelector('input');
  const pair = el('pair');
  const secret = pair.querySelector('input');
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
    return;
  }

  // Keep the private chat credential locked with the existing receipt.
  const storage = 'prestige.door.' + user.id;
  const cipher = iv => ({name:'AES-GCM',iv,additionalData:encoder.encode(storage)});
  async function remember(token) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = await crypto.subtle.encrypt(cipher(iv),user.sessionKey,encoder.encode(token));
    localStorage.setItem(storage,JSON.stringify([...iv,...new Uint8Array(data)]));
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
    pair.querySelector('button').disabled = true;
    try {
      const saved = await session('get');
      if (saved?.id !== user.id) return reload();
      const response = await fetch('/api/door/' + selected,{
        method:sending ? 'POST' : 'GET', body,
        headers:{Authorization:'Bearer ' + token,'X-Prestige-ID':user.id},
        signal:AbortSignal.timeout(8000)
      });
      if (response.status === 403) {
        key = null;
        log.replaceChildren();
        latest = 0;
        compose.hidden = true;
        el('gate').hidden = pair.hidden = false;
        el('notice').textContent = 'Access denied. Check your membership and private Door key.';
        return;
      }
      if (response.status === 429) {
        el('error').textContent = 'Wait a moment before sending again.';
        return;
      }
      if (!response.ok) throw Error();
      const rows = await response.json();
      if (!key) await remember(token);
      key = token;
      secret.value = '';
      el('gate').hidden = true;
      compose.hidden = false;
      if (sending && selected === room && input.value === body) input.value = '';
      if (sending && drafts.get(selected) === body) drafts.delete(selected);
      if (selected === room) render(rows);
      el('error').textContent = '';
    } catch {
      el('error').textContent = sending ? 'Send unconfirmed. Check the chat before retrying.' : 'Cannot connect to Door. Check your connection and browser storage.';
    } finally {
      busy = submit.disabled = pair.querySelector('button').disabled = false;
      if (queuedSend && key && input.value.trim()) {
        queuedSend = false;
        sync(input.value);
      } else if (selected !== room && key) sync();
    }
  }

  pair.onsubmit = event => {
    event.preventDefault();
    sync(undefined,secret.value.trim());
  };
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
  try {
    const bytes = new Uint8Array(JSON.parse(localStorage.getItem(storage)));
    if (bytes.length) key = new TextDecoder().decode(await crypto.subtle.decrypt(cipher(bytes.slice(0,12)),user.sessionKey,bytes.slice(12)));
  } catch { /* Pair again if the saved key could not be unlocked. */ }
  el('notice').textContent = 'Enter the private Door key from your clan admin. This browser will remember it.';
  pair.hidden = false;
  if (key) sync();
  setInterval(() => { if (key && !document.hidden) sync(); },4000);
  setInterval(() => { if (!document.hidden) listAccounts(); },60000);
})();
