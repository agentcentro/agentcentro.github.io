'use strict';
const {createServer} = require('node:http');
const {DatabaseSync} = require('node:sqlite');
const {randomBytes,randomInt,createHash,createHmac,timingSafeEqual,randomUUID} = require('node:crypto');
const {readFileSync,writeFileSync,existsSync} = require('node:fs');
const path = require('node:path');

const read = file => readFileSync(path.join(__dirname,file),'utf8');
const digest = key => createHash('sha256').update(key).digest('hex');
// Serve only the public files needed to sign in locally.
function servePage(req,res) {
  let file = req.url.split('?')[0].slice(1) || 'index';
  if (/^(index|account|join|door|unauthID|clanID)$/.test(file)) file += '.html';
  if (!/^(?:(?:index|account|join|door|unauthID|clanID)\.html|(?:account|accounts|clan-admin|clan-roster|door|join|clean-url|login|script|id-list)\.js|(?:style|door|clan-admin|id-list)\.css|presence\.js|door-(?:notifications|worker|voice)\.js|door\.webmanifest|door-(?:profile|links|gifs|reactions)\.(?:js|css)|(?:members|decisions)\.txt|assets\/prestige-(?:hat|tab-32)\.png)$/.test(file)) return false;
  const types = {webmanifest:'application/manifest+json',js:'text/javascript',html:'text/html',css:'text/css',txt:'text/plain',png:'image/png'};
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
  if (process.env.ACCOUNT_SECRET) {
    if (process.env.ACCOUNT_SECRET.length < 32) throw Error('Use a random ACCOUNT_SECRET of at least 32 characters.');
    return process.env.ACCOUNT_SECRET;
  }
  const secretFile = file + '.secret';
  if (!existsSync(secretFile)) writeFileSync(secretFile,randomBytes(32),{flag:'wx',mode:0o600});
  return readFileSync(secretFile);
}

function openAccounts(file, getMembers = roster) {
  const secret = serverSecret(file);
  const mac = value => createHmac('sha256',secret).update(value).digest();
  const db = new DatabaseSync(file);
  db.exec(`
    CREATE TABLE IF NOT EXISTS accounts (id TEXT PRIMARY KEY, username TEXT, verifier BLOB,
      failures INTEGER DEFAULT 0, retry INTEGER DEFAULT 0);
    CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, id TEXT, expires INTEGER);
    DROP INDEX IF EXISTS one_session_per_player;
    CREATE INDEX IF NOT EXISTS player_sessions ON sessions(id,expires);
    CREATE TABLE IF NOT EXISTS login_requests (
      request TEXT PRIMARY KEY, id TEXT, device TEXT, ticket TEXT UNIQUE, code TEXT,
      expires INTEGER, state TEXT DEFAULT 'pending', blocked INTEGER DEFAULT 0
    );
  `);
  function setPin(id,username) {
    const pair = () => randomInt(10) + String.fromCharCode(97 + randomInt(26));
    const pin = pair() + pair();
    db.prepare(`INSERT INTO accounts(id,username,verifier) VALUES(?,?,?)
      ON CONFLICT(id) DO UPDATE SET username=excluded.username,verifier=excluded.verifier,failures=0,retry=0`)
      .run(id,username,mac('pin:'+id+':'+pin));
    return pin;
  }
  function issue(id) {
    const username = getMembers().get(id);
    if (!username) throw Error('Approved ID required');
    return setPin(id,username);
  }
  function signIn(id,username) {
    const token = randomBytes(32).toString('base64url');
    db.prepare('DELETE FROM sessions WHERE expires<=?').run(Date.now());
    const expires = Date.now()+30*86400000;
    db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(digest(token),id,expires);
    return {id,username,token,expires,receiptSecret:mac('receipt:'+id).toString('hex')};
  }
  const getSession = db.prepare('SELECT a.id,a.username,s.expires FROM sessions s JOIN accounts a ON a.id=s.id WHERE s.hash=? AND s.expires>?');
  const active = db.prepare('SELECT 1 FROM sessions WHERE id=? AND expires>?');
  const blocked = db.prepare('SELECT 1 FROM login_requests WHERE id=? AND device=? AND blocked>?');
  function verify(q) {
    const now=Date.now();
    if(q.op==='start'){
      const users=db.prepare('SELECT id FROM accounts WHERE username=? COLLATE NOCASE AND (? IS NULL OR id=?)').all(q.username,q.id??null,q.id??null);
      if(users.length>1) return {status:409};
      const id=users[0]?.id;
      if(!id) return {status:404};
      if(blocked.get(id,q.device,now)) return {status:403};
      if(!active.get(id,now)) return {status:404};
      db.prepare('DELETE FROM login_requests WHERE expires<=? AND blocked<=?').run(now,now);
      const recent=db.prepare('SELECT device,state FROM login_requests WHERE id=? AND expires>?').all(id,now);
      if(recent.length>=5 || recent.some(r=>r.device===q.device && ['pending','approved'].includes(r.state))) return {status:429};
      const expires=now+300000;
      db.prepare('INSERT INTO login_requests(request,id,device,ticket,code,expires) VALUES(?,?,?,?,?,?)').run(randomUUID(),id,q.device,q.ticket,q.code,expires);
      return {status:200,data:{code:q.code,expires:new Date(expires).toISOString()}};
    }
    if(q.op==='poll'){
      const item=db.prepare('SELECT * FROM login_requests WHERE ticket=? AND device=?').get(q.ticket,q.device);
      if(!item || item.expires<=now || item.state==='used') return {status:410};
      if(item.state==='denied') return {status:403};
      if(item.state==='pending') return {status:202};
      db.prepare("UPDATE login_requests SET state='used' WHERE request=?").run(item.request);
      db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(q.hash,item.id,now+30*86400000);
      return {status:200,data:db.prepare('SELECT id,username FROM accounts WHERE id=?').get(item.id)};
    }
    if(getSession.get(q.hash,now)?.id!==q.id) return {status:401};
    if(q.op==='inbox'){
      const item=db.prepare("SELECT request,code,expires FROM login_requests WHERE id=? AND state='pending' AND expires>? ORDER BY expires LIMIT 1").get(q.id,now);
      return {status:200,data:item || {}};
    }
    const result=db.prepare("UPDATE login_requests SET state=?,blocked=? WHERE request=? AND id=? AND state='pending' AND expires>?")
      .run(q.allow?'approved':'denied',q.allow?0:now+72*3600000,q.request,q.id,now);
    return {status:result.changes?200:410,data:{}};
  }
  function verifyTransaction(q) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result=verify(q);
      db.exec('COMMIT');
      return result;
    } catch(error) {db.exec('ROLLBACK');throw error;}
  }
  let registrations = [];
  const server = createServer(async (req,res) => {
    function reply(status,data = null) {
      res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});
      res.end(JSON.stringify(data));
    }
    try {
      const key = req.headers['x-account-session'] || req.headers.authorization?.match(/^Bearer ([\w-]{43})$/)?.[1];
      if (req.url === '/api/accounts/logout' && req.method === 'POST') {
        if (key) db.prepare('DELETE FROM sessions WHERE hash=?').run(digest(key));
        return reply(200);
      }
      if (req.url === '/api/accounts/session' && req.method === 'POST') {
        const account = key && getSession.get(digest(key),Date.now());
        return account ? reply(200,{...account,hasPassword:Boolean(account.hasPassword)}) : reply(401);
      }
      if (['/api/accounts/register','/api/accounts/login','/api/accounts/verify','/api/accounts/roblox'].includes(req.url)) {
        if (req.method !== 'POST' || req.headers['content-type'] !== 'application/json') return reply(400);
        if (!(Number(req.headers['content-length']) <= 4000)) return reply(413);
        let body = '';
        req.setEncoding('utf8');
        for await (const chunk of req) body += chunk;
        let data;
        try { data = JSON.parse(body); } catch { return reply(400); }
        if (req.url.endsWith('/verify')) {
          const {verifyLogin}=await import('./supabase/functions/accounts/handler.mjs');
          const result=await verifyLogin(data,key,value=>value.startsWith('session:')?digest(value.slice(8)):mac(value),verifyTransaction);
          return reply(result.status,await result.json());
        }
        if (req.url.endsWith('/roblox')) {
          const {robloxLookup}=await import('./supabase/functions/accounts/handler.mjs');
          const result=await robloxLookup(data?.username);
          return reply(result.status,await result.json());
        }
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
        if (typeof id !== 'string') return reply(400);
        if(typeof pin!=='string' || !/^(?:[0-9][a-z]){2}$/.test(pin)) return reply(401);
        if(blocked.get(id,mac('device:'+data.device),Date.now())) return reply(403);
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
        if(active.get(id,Date.now())) return reply(423);
        const login = signIn(id,user.username);
        return login ? reply(200,login) : reply(423);
      }
      if (req.method === 'GET' && servePage(req,res)) return;
      return reply(404);
    } catch (error) {
      console.error(error.message);
      reply(500);
    }
  });
  server.on('close',()=>db.close());
  return {server,issue};
}

module.exports = {openAccounts,roster};
if (require.main === module) {
  if (!process.env.ACCOUNT_DB) throw Error('Set ACCOUNT_DB to a private database path outside the website.');
  const service = openAccounts(process.env.ACCOUNT_DB);
  if (process.argv[2] === 'issue') console.log(service.issue(process.argv[3]));
  else service.server.listen(Number(process.env.PORT || 8787),'127.0.0.1');
}
