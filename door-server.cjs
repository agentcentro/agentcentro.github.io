'use strict';
const {createServer} = require('node:http');
const {DatabaseSync} = require('node:sqlite');
const {randomBytes,createHash} = require('node:crypto');
const {readFileSync} = require('node:fs');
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

function roster() {
  const blocked = read('unauthID.html').match(/<script[^>]*id="ids"[^>]*>([^<]*)<\/script>/)[1];
  const excluded = new Set(blocked.split(/\s+/));
  for (const line of read('decisions.txt').split(/\r?\n/)) excluded.add(line.split(' | ')[0]);
  const members = new Map();
  for (const line of read('members.txt').split(/\r?\n/)) {
    const [id,name] = line.split(' | ');
    if (name && !excluded.has(id)) members.set(id,name);
  }
  return members;
}

function openDoor(file, getMembers = roster) {
  const db = new DatabaseSync(file);
  db.exec(`
    CREATE TABLE IF NOT EXISTS keys (id TEXT PRIMARY KEY, hash TEXT UNIQUE, lastPost INTEGER DEFAULT 0);
    CREATE TABLE IF NOT EXISTS messages (seq INTEGER PRIMARY KEY, room TEXT, username TEXT, body TEXT, sent INTEGER);
    CREATE INDEX IF NOT EXISTS history ON messages(room,seq);
  `);
  function issue(id) {
    if (!getMembers().has(id)) throw Error('Approved ID required');
    const key = randomBytes(32).toString('base64url');
    db.prepare('INSERT OR REPLACE INTO keys(id,hash) VALUES (?,?)').run(id,digest(key));
    return key;
  }

  const server = createServer(async (req,res) => {
    function reply(status,data = null) {
      res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});
      res.end(JSON.stringify(data));
    }
    try {
      const room = req.url.match(/^\/api\/door\/(general|matches|off-topic)$/)?.[1];
      if (!room && req.method === 'GET' && servePage(req,res)) return;
      if (!room) return reply(404);
      if (!['GET','POST'].includes(req.method)) return reply(405);
      const key = req.headers.authorization?.match(/^Bearer ([\w-]{43})$/)?.[1];
      const account = key && db.prepare('SELECT id FROM keys WHERE hash=?').get(digest(key));
      const username = account && getMembers().get(account.id);
      if (!username || account.id !== req.headers['x-prestige-id']) return reply(403);
      if (req.method === 'POST') {
        if (!(Number(req.headers['content-length']) <= 4000)) return reply(413);
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        const body = Buffer.concat(chunks).toString().trim();
        if (!body || body.length > 1000) return reply(400);
        const now = Date.now();
        const update = db.prepare('UPDATE keys SET lastPost=? WHERE id=? AND hash=? AND lastPost<=?');
        if (!update.run(now,account.id,digest(key),now-800).changes) return reply(429);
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
