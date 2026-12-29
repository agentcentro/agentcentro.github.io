const accountApi = typeof location !== 'undefined' &&
  ['prestigeclan.com','www.prestigeclan.com','agentcentro.github.io'].includes(location.hostname)
  ? 'https://kmfhsebmoxbrcppxhiuk.supabase.co/functions/v1/accounts'
  : '/api/accounts';
function accountHeaders(token,id) {
  return { 'X-Account-Session':token,'X-Prestige-ID':id };
}

const pendingKey = 'prestige.pending.v1';
const receiptKey = id => 'prestige.receipt.v1.' + id;
const encoder = new TextEncoder();

function generateApplicationId() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code;
  do {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    code = Array.from(bytes, byte => alphabet[byte % alphabet.length]).join('');
  } while (!/[A-Z]/.test(code) || !/[0-9]/.test(code));
  return code.match(/.{4}/g).join('-');
}

async function receiptPasswordKey(password, salt) {
  const material = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    {name:'PBKDF2', salt, iterations:600000, hash:'SHA-256'}, material,
    {name:'AES-GCM', length:256}, false, ['encrypt','decrypt']
  );
}

function rosterUrl(file) {
  const live = ['prestigeclan.com','www.prestigeclan.com','agentcentro.github.io'].includes(location.hostname);
  // GitHub's CDN can return an old branch snapshot even with cache: 'no-store'.
  return live ? 'https://raw.githubusercontent.com/agentcentro/agentcentro.github.io/main/' + file + '?check=' + Date.now() : file;
}

function watchPending(shouldCheck, check) {
  let busy = false;
  async function update() {
    if (busy || document.hidden || !shouldCheck()) return;
    busy = true;
    try { await check(); } finally { busy = false; }
  }
  window.setInterval(update, 30000);
  window.addEventListener('focus', update);
  window.addEventListener('storage', event => {
    if (event.key === pendingKey) update();
  });
}

async function readDecisions(url) {
  const response = await fetch(url, {cache:'no-store',signal:AbortSignal.timeout(8000)});
  if (!response.ok) throw new Error('Application decisions unavailable');
  const decisions = new Map();
  for (const line of (await response.text()).split(/\r?\n/)) {
    if (!line || line.startsWith('#')) continue;
    const [id,state] = line.split(' | ');
    if (state === 'Rejected' || state === 'BANNED!') decisions.set(id,state);
  }
  return decisions;
}

async function clanDecisions() {
  const response = await fetch(accountApi+'/decisions',{
    method:'POST',cache:'no-store',signal:AbortSignal.timeout(8000)
  });
  if (!response.ok) throw Error('Clan decisions unavailable');
  const {decisions} = await response.json();
  return decisions.map(({id,state})=>[id,state]);
}

async function applicationDecisions() {
  const source = rosterUrl('decisions.txt');
  if (source === 'decisions.txt') return readDecisions(source);
  // Decisions are append-only. Either CDN can lag behind a workflow commit.
  const [live,copies] = await Promise.all([
    clanDecisions(),
    Promise.allSettled([readDecisions(source), readDecisions('decisions.txt?check=' + Date.now())])
  ]);
  const available = copies.filter(copy => copy.status === 'fulfilled');
  if (!available.length) throw new Error('Application decisions unavailable');
  const combined = new Map(live);
  for (const copy of available) {
    for (const [id,state] of copy.value) {
      if (combined.get(id)!=='BANNED!') combined.set(id,state);
    }
  }
  return combined;
}

async function isApproved(id, username) {
  const url = rosterUrl('members.txt');
  try {
    const response = await fetch(url, {cache:'no-store',signal:AbortSignal.timeout(8000)});
    if (!response.ok) throw new Error();
    return (await response.text()).split(/\r?\n/).some(line => {
      const [code, name] = line.split(' | ');
      return code === id && name && (!username || name.toLowerCase() === username.toLowerCase());
    });
  } catch {
    throw new Error('Approval status unavailable. Please try again later.');
  }
}

async function pendingReceipt() {
  const id = localStorage.getItem(pendingKey);
  if (!id) return {pending:false};
  try {
    const state = await membershipStatus({id});
    if (state === 'BANNED!') return {pending:true,id,banned:true};
    if (state === 'Accepted' || state === 'Rejected') {
      if (localStorage.getItem(pendingKey) === id) localStorage.removeItem(pendingKey);
      return {pending:false};
    }
  } catch {
    return {pending:true,id,offline:true};
  }
  return {pending:true,id};
}

async function registerReceipt({id = generateApplicationId(),username,password,profile,experience,description}) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await receiptPasswordKey(password,salt);
  const payload = encoder.encode(JSON.stringify({id,username,profile,experience,description}));
  const encrypted = await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:encoder.encode(id)},key,payload);
  function save() {
    const pending = localStorage.getItem(pendingKey);
    if (pending) return {id:pending,pending:true};
    localStorage.setItem(receiptKey(id),JSON.stringify({salt:[...salt],iv:[...iv],data:[...new Uint8Array(encrypted)]}));
    try {
      localStorage.setItem(pendingKey,id);
    } catch (error) {
      localStorage.removeItem(receiptKey(id));
      throw error;
    }
    return {id,created:true,sessionKey:key};
  }
  return navigator.locks ? navigator.locks.request(pendingKey,save) : save();
}

async function unlockReceipt(id,password,sessionKey) {
  const raw = localStorage.getItem(receiptKey(id));
  if (!raw) throw new Error('No receipt for this ID in this browser. Check the ID and use the browser you applied with.');
  try {
    const {salt,iv,data} = JSON.parse(raw);
    const key = sessionKey || await receiptPasswordKey(password,new Uint8Array(salt));
    const plain = await crypto.subtle.decrypt({
      name:'AES-GCM',iv:new Uint8Array(iv),additionalData:encoder.encode(id)
    },key,new Uint8Array(data));
    const receipt = JSON.parse(new TextDecoder().decode(plain));
    Object.defineProperty(receipt,'sessionKey',{value:key});
    return receipt;
  } catch {
    throw new Error('Could not unlock this receipt. Check your password.');
  }
}

function applicationMessage({id,username,profile,experience,description}) {
  return `Prestige clan application\n\nTo approve, open the workflow and paste the following line into Run workflow.\n${id} | ${username}\nhttps://github.com/agentcentro/agentcentro.github.io/actions/workflows/approve.yml\n\nRoblox username: ${username}\nRoblox profile: ${profile}\nRoblox Rivals experience: ${experience}\nDescription: ${description}\n`;
}

function emailDraft(contents,id) {
  return 'mailto:f3llencentroscape@gmail.com?subject=' + encodeURIComponent('Prestige clan application / ' + id) +
    '&body=' + encodeURIComponent(contents);
}

// IndexedDB can store a non-exportable CryptoKey without serializing the password.
function session(action, user) {
  return new Promise((resolve,reject) => {
    const request = indexedDB.open('prestige.sessions',1);
    request.onupgradeneeded = () => request.result.createObjectStore('login');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      try {
        const tx = db.transaction('login',action === 'get' ? 'readonly' : 'readwrite');
        const store = tx.objectStore('login');
        const op = action === 'put'
          ? store.put(user.token
            ? {id:user.id,username:user.username,token:user.token,key:user.sessionKey,expires:user.expires}
            : {id:user.id,key:user.sessionKey},'current')
          : store[action]('current');
        tx.oncomplete = () => resolve(op.result);
        tx.onabort = () => reject(tx.error);
      } catch (error) {
        reject(error);
      } finally {
        db.close();
      }
    };
  });
}

async function savedAccount({verify=false}={}) {
  const saved = await session('get');
  if (saved?.token) {
    if (saved.expires <= Date.now()) return verify ? {id:saved.id,expired:true} : null;
    let identity = saved;
    if (verify) {
      const response = await fetch(accountApi+'/session',{
        method:'POST',headers:accountHeaders(saved.token,saved.id),signal:AbortSignal.timeout(10000)
      });
      if (response.status === 401) return {id:saved.id,expired:true};
      if (!response.ok) throw Error('Could not verify your session.');
      identity = await response.json();
      if (identity.id !== saved.id) return {id:saved.id,expired:true};
    }
    const receipt = saved.key && await unlockReceipt(saved.id,null,saved.key).catch(()=>null);
    return { ...receipt,id:identity.id,username:identity.username,token:saved.token,hasPassword:identity.hasPassword,isGuest:identity.isGuest===true };
  }
  return saved?.key && unlockReceipt(saved.id,null,saved.key);
}

async function pinRequest(action,data,headers={}) {
  const response = await fetch(accountApi+'/'+action,{
    method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(data),
    signal:AbortSignal.timeout(10000)
  }).catch(()=>null);
  if (response?.status === 429) throw Error('Too many attempts. Please wait before trying again.');
  if (response?.status === 423) {
    const error = Error('This account is already signed in. Sign out in the original browser first, or wait for its 30-day session to expire.');
    error.code = 'session_active';
    throw error;
  }
  if (action==='register' && response?.status===403) throw Error('This Roblox username is banned from the clan.');
  if (action==='redeem') {
    if (response?.status === 409) throw Error('This link belongs to another player. Open it in their browser or sign out first.');
    if ([400,401].includes(response?.status)) throw Error('This link has expired or was already used. Sign in with your saved PIN.');
  }
  if (action==='password') {
    if (response?.status===401) throw Error('Your session ended. Sign in again to create a password.');
    if (response?.status===409) throw Error('This account already has a password.');
    if (response?.status===400) throw Error('Choose a password with 15 to 128 characters.');
  }
  if (action==='login' && response?.status===400) throw Error('Enter the full Prestige ID, including the three dashes.');
  if (response?.status === 401) throw Error('Check your Prestige ID and password or PIN.');
  if (!response?.ok) throw Error('Prestige account service unavailable. Please try again later.');
  return response.json();
}

async function createAccountPassword(password,id) {
  const saved=await session('get');
  if (!saved?.token || saved.id!==id || saved.expires<=Date.now()) {
    throw Error('Your session changed. Reload this page before creating a password.');
  }
  return pinRequest('password',{id,password},accountHeaders(saved.token,id));
}

async function releaseSession(user) {
  if (!user?.token) return;
  const response = await fetch(accountApi+'/logout',{
    method:'POST',headers:accountHeaders(user.token,user.id),signal:AbortSignal.timeout(8000)
  });
  if (!response.ok && response.status!==401) throw Error('Could not sign out.');
}

async function saveLogin(user) {
  const previous = await session('get').catch(()=>null);
  try {
    if (previous?.token && previous.token!==user.token && previous.expires>Date.now()) {
      await releaseSession(previous);
    }
    await session('put',user);
  } catch (error) {
    // A failed storage write must not reserve a browser slot for 30 days.
    await releaseSession(user).catch(()=>{});
    throw error;
  }
}

async function joinWithPin(application) {
  const pending = localStorage.getItem(pendingKey);
  if (pending) return {id:pending,pending:true};
  const user = await pinRequest('register',{username:application.username});
  let result;
  try {
    result = await registerReceipt({...application,id:user.id,password:user.receiptSecret});
  } finally {
    if (!result?.created) await releaseSession(user).catch(()=>{});
  }
  let signedIn = false;
  try {
    await saveLogin({...user,sessionKey:result.sessionKey});
    signedIn = true;
    if (typeof BroadcastChannel === 'function') {
      const changes = new BroadcastChannel('prestige.login');
      changes.postMessage('changed');
      changes.close();
    }
  } catch { /* Still show the PIN and allow submission if IndexedDB is blocked. */ }
  return {id:user.id,pin:user.pin,created:true,signedIn};
}

async function signInWithPin(id,value) {
  const pin = value.trim().toLowerCase();
  const isPin = value.length<15 && /^(?:[0-9][a-z]){2}$/.test(pin);
  try {
    if (!isPin) {
      const length = [...value.normalize('NFC')].length;
      if (length<15 || length>128 || !value.trim()) throw Error('Enter your password or the four-character PIN from signup.');
    }
    const user = await pinRequest('login',isPin ? {id,pin} : {id,password:value});
    return accountSession(user);
  } catch (error) {
    if (error.code==='session_active') throw error;
    // Old drafts can still open offline, without creating a server session.
    if (!isPin && value.length>=12 && localStorage.getItem(receiptKey(id))) {
      const receipt=await unlockReceipt(id,value).catch(()=>null);
      if (receipt) return receipt;
    }
    throw error;
  }
}

async function accountSession(user) {
  const {id} = user;
  // A password-era application uses a different key. Keep it for this ID only,
  // after Supabase has independently authenticated the PIN.
  const previous = await session('get').catch(()=>null);
  const oldKey = previous?.id === id ? previous.key : undefined;
  const receipt = await unlockReceipt(id,user.receiptSecret,oldKey).catch(()=>null);
  return {id,username:user.username,token:user.token,expires:user.expires,sessionKey:receipt?.sessionKey};
}

async function membershipStatus(user) {
  const decision = (await applicationDecisions()).get(user.id);
  if (decision === 'BANNED!') return decision;
  const response = await fetch('/unauthID', {cache:'no-store',signal:AbortSignal.timeout(8000)});
  if (!response.ok) throw new Error('Unauthorized IDs unavailable');
  const page = new DOMParser().parseFromString(await response.text(),'text/html');
  const ids = page.querySelector('script#ids[type="text/plain"]');
  if (!ids) throw new Error('Missing unauthorized IDs');
  if (ids.textContent.split(/\s+/).includes(user.id)) return 'BANNED!';
  if (decision === 'Rejected') return decision;
  if (user.isGuest) return 'Guest';
  return await isApproved(user.id,user.username) ? 'Accepted' : 'Pending';
}
