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

async function isApproved(id, username) {
  const live = ['prestigeclan.com','www.prestigeclan.com','agentcentro.github.io'].includes(location.hostname);
  const url = live ? 'https://raw.githubusercontent.com/agentcentro/agentcentro.github.io/main/members.txt' : 'members.txt';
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
    if (await isApproved(id)) {
      if (localStorage.getItem(pendingKey) === id) localStorage.removeItem(pendingKey);
      return {pending:false};
    }
  } catch {
    return {pending:true,id,offline:true};
  }
  return {pending:true,id};
}

async function registerReceipt({username,password,profile,experience,description}) {
  const id = generateApplicationId();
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
    return {id,created:true};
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
