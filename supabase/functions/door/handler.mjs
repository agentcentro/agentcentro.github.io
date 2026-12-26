import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { Buffer } from 'node:buffer';

const headers = {
  'Access-Control-Allow-Origin':'*',
  'Access-Control-Allow-Headers':'authorization, content-type, x-prestige-id, x-door-session',
  'Access-Control-Allow-Methods':'GET, POST, OPTIONS',
  'Cache-Control':'no-store'
};
const reply = (status,data=null) => Response.json(data,{status,headers});
const random = () => randomBytes(32).toString('base64url');
const pinPair = () => randomInt(10)+String.fromCharCode(97+randomInt(26));
function applicationId() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let id;
  do {
    id = Array.from({length:16},()=>alphabet[randomInt(32)]).join('').match(/.{4}/g).join('-');
  } while (!/[0-9]/.test(id) || !/[A-Z]/.test(id));
  return id;
}

async function loadRoster() {
  const root = 'https://raw.githubusercontent.com/agentcentro/agentcentro.github.io/main/';
  const [members,decisions,page] = await Promise.all(['members.txt','decisions.txt','unauthID.html'].map(async file=>{
    const res = await fetch(root+file+'?check='+Date.now(),{signal:AbortSignal.timeout(6500)});
    if (!res.ok) throw Error('Roster unavailable');
    return res.text();
  }));
  const roster = Object.create(null), denied = Object.create(null);
  for (const line of members.split(/\r?\n/)) {
    const [id,name] = line.split(' | ');
    if (name) roster[id]=name;
  }
  for (const line of decisions.split(/\r?\n/)) {
    const [id,state] = line.split(' | ');
    if (state==='Rejected' || state==='BANNED!') denied[id]=state;
  }
  const blocked = page.match(/<script[^>]*id="ids"[^>]*>([^<]*)<\/script>/)[1];
  for (const id of blocked.split(/\s+/)) if (id) denied[id]='BANNED!';
  return {roster,denied};
}

export function doorHandler(secret,rpc,readRoster=loadRoster) {
  const mac = value=>createHmac('sha256',secret).update(value).digest('hex');
  let cached,refreshAt=0;
  return async req=>{
    if (req.method==='OPTIONS') return new Response(null,{headers});
    try {
      const action = new URL(req.url).pathname.split('/').pop();
      const auth = ['login','register','upgrade','logout'].includes(action);
      if (!auth && !['accounts','general','matches','off-topic'].includes(action)) return reply(404);
      if (auth ? req.method!=='POST' : !['GET','POST'].includes(req.method)) return reply(405);
      if (Number(req.headers.get('content-length'))>4000) return reply(413);
      const token = req.headers.get('x-door-session') || req.headers.get('authorization')?.replace(/^Bearer /,'');
      const q = {action};
      if (!auth || action==='logout') {
        if (!token || !/^[\w-]{43}$/.test(token)) return reply(401);
        q.hash=mac('session:'+token);
        q.id=req.headers.get('x-prestige-id');
        if (action==='logout') return reply((await rpc(q)).status);
        if (req.method==='POST') {
          if (action==='accounts') return reply(405);
          q.body=(await req.text()).trim();
          if (!q.body || q.body.length>1000) return reply(400);
        }
      }
      if (Date.now()>=refreshAt) {
        refreshAt=Date.now()+10000;
        cached=readRoster();
      }
      const {roster,denied}=await cached;
      Object.assign(q,{roster,denied});
      if (!auth) {
        const result=await rpc(q);
        return reply(result.status,result.data);
      }
      let data;
      try { data=await req.json(); } catch { return reply(400); }
      q.id=action==='register' ? applicationId() : data?.id;
      if (typeof q.id!=='string' || !/^(?:[A-Z0-9]{4}-){3}[A-Z0-9]{4}$/.test(q.id)) return reply(400);
      if (action==='register') {
        if (typeof data?.username!=='string' || !/^[A-Za-z0-9_]{1,30}$/.test(data.username)) return reply(400);
        q.username=data.username;
      }
      if (action==='upgrade') {
        q.username=roster[q.id];
        if (!q.username || denied[q.id]) return reply(403);
        if (!data.ticket) {
          if (typeof data.profileId!=='string' || !/^[1-9]\d{0,15}$/.test(data.profileId)) return reply(400);
          const payload=[q.id,data.profileId,Date.now()+600000,random()].join('.');
          const ticket=payload+'.'+mac('ticket:'+payload);
          return reply(200,{ticket,code:'Prestige-'+mac('code:'+ticket).slice(0,12)});
        }
        const [id,profileId,expires,nonce,signature]=String(data.ticket).split('.');
        const payload=[id,profileId,expires,nonce].join('.');
        if (q.id!==id || !(Number(expires)>Date.now()) || !/^[a-f0-9]{64}$/.test(signature) ||
          !timingSafeEqual(Buffer.from(signature),Buffer.from(mac('ticket:'+payload)))) return reply(410);
        const res=await fetch('https://users.roblox.com/v1/users/'+profileId,{signal:AbortSignal.timeout(6000)});
        if (!res.ok) return reply(503);
        const profile=await res.json();
        if (String(profile.id)!==profileId || profile.isBanned || profile.name.toLowerCase()!==q.username.toLowerCase()) return reply(403);
        if (!profile.description?.includes('Prestige-'+mac('code:'+data.ticket).slice(0,12))) return reply(202);
      }
      const pin=action==='login' ? data.pin : pinPair()+pinPair();
      if (typeof pin!=='string' || !/^(?:\d[a-z]){2}$/.test(pin)) return reply(401);
      const session=random();
      q.verifier=mac('pin:'+q.id+':'+pin);
      q.hash=mac('session:'+session);
      const result=await rpc(q);
      if (result.status!==200) return reply(result.status);
      return reply(action==='login'?200:201,{
        id:q.id,username:result.data.username,token:session,expires:Date.now()+30*86400000,
        receiptSecret:mac('receipt:'+q.id),pin:action==='login'?undefined:pin
      });
    } catch { return reply(503); }
  };
}
