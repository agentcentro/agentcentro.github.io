'use strict';
const {createServer} = require('node:http');
const {DatabaseSync} = require('node:sqlite');
const {randomBytes,randomInt,createHash,createHmac,timingSafeEqual} = require('node:crypto');
const {readFileSync,writeFileSync,existsSync} = require('node:fs');
const path = require('node:path');

const read = file => readFileSync(path.join(__dirname,file),'utf8');
const digest = key => createHash('sha256').update(key).digest('hex');

// Serve only the public files needed to run Door and sign in locally.
function servePage(req,res) {
  let file = req.url.split('?')[0].slice(1) || 'index';
  if (/^(index|door|account|join|unauthID)$/.test(file)) file += '.html';
  if (!/^(?:(?:index|door|account|join|unauthID)\.html|(?:door|account|accounts|join|clean-url|login|script|id-list)\.js|(?:door|style|id-list)\.css|(?:members|decisions)\.txt|assets\/prestige-(?:hat|tab-32)\.png)$/.test(file)) return false;
  const types = {js:'text/javascript',html:'text/html',css:'text/css',txt:'text/plain',png:'image/png'};
  const data = readFileSync(path.join(__dirname,file));
  res.writeHead(200,{'Content-Type':types[file.split('.').pop()],'Cache-Control':'no-store'});
  res.end(data);
  return true;
}

function roster(load = read) {
  const blocked = load('unauthID.html').match(/<script[^>]*id="ids"[^>]*>([^<]*)<\/script>/)[1];
  const members = new Map();
  for (const line of load('members.txt').split(/\r?\n/)) {
    const [id,name] = line.split(' | ');
    if (name) members.set(id,name);
  }
  // An absent ID is pending. Explicit denials override the approved roster.
  for (const line of load('decisions.txt').split(/\r?\n/)) {
    const [id,state] = line.split(' | ');
    if (state === 'Rejected' || state === 'BANNED!') members.set(id,null);
  }
  for (const id of blocked.trim().split(/\s+/)) if (id) members.set(id,null);
  return members;
}

function serverSecret(file) {
  if (file === ':memory:') return randomBytes(32);
  if (process.env.DOOR_SECRET) {
    if (process.env.DOOR_SECRET.length < 32) throw Error('Use a random DOOR_SECRET of at least 32 characters.');
    return process.env.DOOR_SECRET;
  }
  const secretFile = file + '.secret';
  if (!existsSync(secretFile)) writeFileSync(secretFile,randomBytes(32),{flag:'wx',mode:0o600});
  return readFileSync(secretFile);
}

async function robloxProfile(profileId) {
  const response = await fetch('https://users.roblox.com/v1/users/'+profileId,{
    signal:AbortSignal.timeout(6000),redirect:'error'
  });
  if (!response.ok) throw Error('Roblox profile unavailable');
  return response.json();
}

function openDoor(file, getMembers = roster, readProfile = robloxProfile) {
  const secret = serverSecret(file);
  const mac = value => createHmac('sha256',secret).update(value).digest();
  const db = new DatabaseSync(file);
  db.exec(`
    CREATE TABLE IF NOT EXISTS accounts (id TEXT PRIMARY KEY, username TEXT, verifier BLOB,
      failures INTEGER DEFAULT 0, retry INTEGER DEFAULT 0, lastPost INTEGER DEFAULT 0);
    CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, id TEXT, expires INTEGER);
    CREATE INDEX IF NOT EXISTS devices ON sessions(id);
    CREATE TABLE IF NOT EXISTS approved (id TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS messages (seq INTEGER PRIMARY KEY, room TEXT, username TEXT, body TEXT, sent INTEGER);
    CREATE INDEX IF NOT EXISTS history ON messages(room,seq);
  `);
  function setPin(id,username) {
    const pair = () => randomInt(10) + String.fromCharCode(97 + randomInt(26));
    const pin = pair() + pair();
    db.prepare('DELETE FROM sessions WHERE id=?').run(id);
    db.prepare('INSERT OR REPLACE INTO accounts(id,username,verifier) VALUES(?,?,?)')
      .run(id,username,mac('pin:'+id+':'+pin));
    return pin;
  }
  function issue(id) {
    const username = getMembers().get(id);
    if (!username) throw Error('Approved ID required');
    db.prepare('INSERT OR IGNORE INTO approved VALUES(?)').run(id);
    return setPin(id,username);
  }
  function signIn(id,username) {
    const token = randomBytes(32).toString('base64url');
    db.prepare('DELETE FROM sessions WHERE expires<=?').run(Date.now());
    const expires = Date.now()+30*86400000;
    db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(digest(token),id,expires);
    return {id,username,token,expires,receiptSecret:mac('receipt:'+id).toString('hex')};
  }

  let registrations = [];
  function chatIdentity(account,members) {
    const name = members.get(account.id);
    if (name === null) return null;
    if (name) {
      if (name.toLowerCase() !== account.username.toLowerCase()) return null;
      db.prepare('INSERT OR IGNORE INTO approved VALUES(?)').run(account.id);
      return name;
    }
    if (db.prepare('SELECT 1 FROM approved WHERE id=?').get(account.id)) return null;
    return account.username + ' (pending)';
  }
  // Only the original browser gets the private ticket. The public code alone
  // must never be sufficient to claim an account.
  const challenges = new Map();
  const legacyKeys = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='keys'").get();
  const exists = id => db.prepare('SELECT 1 FROM accounts WHERE id=?').get(id);
  async function upgrade(data,reply) {
    const {id,profileId,ticket} = data || {};
    const username = getMembers().get(id);
    if (!username) return reply(403);
    if (exists(id)) return reply(409);
    if (legacyKeys && typeof data.legacyKey === 'string' &&
        db.prepare('SELECT 1 FROM keys WHERE id=? AND hash=?').get(id,digest(data.legacyKey))) {
      return finishUpgrade(id,username,reply);
    }
    const now = Date.now();
    for (const [key,entry] of challenges) if (entry.expires <= now) challenges.delete(key);
    if (!ticket) {
      if (typeof profileId !== 'string' || !/^[1-9]\d{0,15}$/.test(profileId)) return reply(400);
      if (challenges.size >= 100) return reply(429);
      const ticket = randomBytes(32).toString('base64url');
      const code = 'Prestige-' + randomBytes(6).toString('hex');
      challenges.set(ticket,{id,profileId,code,expires:now+600000,next:0});
      return reply(200,{ticket,code});
    }
    const entry = challenges.get(ticket);
    if (!entry || entry.id !== id) return reply(410);
    if (now < entry.next) return reply(429);
    entry.next = now+5000;
    let profile;
    try { profile = await readProfile(entry.profileId); } catch { return reply(503); }
    if (String(profile.id) !== entry.profileId || profile.isBanned ||
        profile.name?.toLowerCase() !== username.toLowerCase()) return reply(403);
    if (!profile.description?.includes(entry.code)) return reply(202);
    if (entry.expires <= Date.now() || getMembers().get(id) !== username) return reply(410);
    challenges.delete(ticket);
    return finishUpgrade(id,username,reply);
  }
  function finishUpgrade(id,username,reply) {
    // Never replace an existing PIN, even if two checks complete together.
    db.exec('BEGIN IMMEDIATE');
    try {
      if (exists(id)) {
        db.exec('ROLLBACK');
        return reply(409);
      }
      const pin = setPin(id,username);
      db.prepare('INSERT OR IGNORE INTO approved VALUES(?)').run(id);
      const user = signIn(id,username);
      if (legacyKeys) db.prepare('DELETE FROM keys WHERE id=?').run(id);
      db.exec('COMMIT');
      return reply(201,{...user,pin});
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  const server = createServer(async (req,res) => {
    function reply(status,data = null) {
      res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});
      res.end(JSON.stringify(data));
    }
    try {
      const key = req.headers['x-door-session'] || req.headers.authorization?.match(/^Bearer ([\w-]{43})$/)?.[1];
      if (req.url === '/api/door/logout' && req.method === 'POST') {
        if (key) db.prepare('DELETE FROM sessions WHERE hash=?').run(digest(key));
        return reply(200);
      }
      if (['/api/door/register','/api/door/login','/api/door/upgrade'].includes(req.url)) {
        if (req.method !== 'POST' || req.headers['content-type'] !== 'application/json') return reply(400);
        if (!(Number(req.headers['content-length']) <= 512)) return reply(413);
        let body = '';
        for await (const chunk of req) body += chunk;
        let data;
        try { data = JSON.parse(body); } catch { return reply(400); }
        if (req.url.endsWith('/upgrade')) return await upgrade(data,reply);
        if (req.url.endsWith('/register')) {
          if (typeof data?.username !== 'string' || !/^[a-zA-Z0-9_]{1,30}$/.test(data.username)) return reply(400);
          registrations = registrations.filter(time => time > Date.now()-60000);
          if (registrations.length >= 30) return reply(429);
          registrations.push(Date.now());
          const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
          let id;
          do {
            id = Array.from({length:16},()=>alphabet[randomInt(alphabet.length)]).join('').match(/.{4}/g).join('-');
          } while (!/[0-9]/.test(id) || !/[A-Z]/.test(id));
          const pin = setPin(id,data.username);
          return reply(201,{...signIn(id,data.username),pin});
        }
        const {id,pin} = data || {};
        if (typeof id !== 'string' || typeof pin !== 'string' || !/^(?:[0-9][a-z]){2}$/.test(pin)) return reply(401);
        const user = db.prepare('SELECT * FROM accounts WHERE id=?').get(id);
        if (!user) return reply(401);
        if (user.retry > Date.now()) return reply(429);
        if (!timingSafeEqual(user.verifier,mac('pin:'+id+':'+pin))) {
          const failures = user.failures+1;
          const delay = failures < 5 ? 0 : Math.min(86400000,900000 * 2**(failures-5));
          db.prepare('UPDATE accounts SET failures=?,retry=? WHERE id=?').run(failures,Date.now()+delay,id);
          return reply(delay ? 429 : 401);
        }
        db.prepare('UPDATE accounts SET failures=0,retry=0 WHERE id=?').run(id);
        return reply(200,signIn(id,user.username));
      }
      const room = req.url.match(/^\/api\/door\/(general|matches|off-topic|accounts)$/)?.[1];
      if (!room && req.method === 'GET' && servePage(req,res)) return;
      if (!room) return reply(404);
      if (!['GET','POST'].includes(req.method)) return reply(405);
      const account = key && db.prepare('SELECT id,username FROM sessions JOIN accounts USING(id) WHERE hash=? AND expires>?').get(digest(key),Date.now());
      if (!account) return reply(401);
      const members = getMembers();
      let username = chatIdentity(account,members);
      if (!username || account.id !== req.headers['x-prestige-id']) return reply(403);
      if (room === 'accounts') {
        if (req.method !== 'GET') return reply(405);
        const names = new Set([...members.values()].filter(Boolean));
        for (const user of db.prepare('SELECT id,username FROM accounts').all()) {
          const label = chatIdentity(user,members);
          if (label) names.add(label);
        }
        return reply(200,[...names].sort());
      }
      if (req.method === 'POST') {
        if (!(Number(req.headers['content-length']) <= 4000)) return reply(413);
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        const body = Buffer.concat(chunks).toString().trim();
        if (!body || body.length > 1000) return reply(400);
        username = chatIdentity(account,getMembers());
        if (!username) return reply(403);
        const now = Date.now();
        const update = db.prepare('UPDATE accounts SET lastPost=? WHERE id=? AND lastPost<=? AND EXISTS (SELECT 1 FROM sessions WHERE hash=?)');
        if (!update.run(now,account.id,now-800,digest(key)).changes) return reply(429);
        db.prepare('INSERT INTO messages(room,username,body,sent) VALUES (?,?,?,?)').run(room,username,body,now);
      }
      const rows = db.prepare('SELECT seq,username,body,sent FROM messages WHERE room=? ORDER BY seq DESC LIMIT 100').all(room);
      reply(200,rows.reverse());
    } catch (error) {
      console.error(error.message);
      reply(500);
    }
  });
  server.on('close',()=>db.close());
  return {server,issue};
}

module.exports = {openDoor,roster};
if (require.main === module) {
  if (!process.env.DOOR_DB) throw Error('Set DOOR_DB to a private database path outside the website.');
  const door = openDoor(process.env.DOOR_DB);
  if (process.argv[2] === 'issue') console.log(door.issue(process.argv[3]));
  else door.server.listen(Number(process.env.PORT || 8787),'127.0.0.1');
}
