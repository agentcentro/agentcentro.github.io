import { createHmac, randomBytes, randomInt } from 'node:crypto';

const headers = {
  'Access-Control-Allow-Origin':'*',
  'Access-Control-Allow-Headers':'authorization, content-type, x-prestige-id, x-account-session',
  'Access-Control-Allow-Methods':'POST, OPTIONS',
  'Cache-Control':'no-store'
};
const reply = (status,data=null) => Response.json(data,{status,headers});
const random = () => randomBytes(32).toString('base64url');
const pinPair = () => randomInt(10)+String.fromCharCode(97+randomInt(26));
const encoder = new TextEncoder();
async function passwordVerifier(password,salt) {
  const key=await crypto.subtle.importKey('raw',encoder.encode(password),'PBKDF2',false,['deriveBits']);
  const bits=await crypto.subtle.deriveBits({
    name:'PBKDF2',hash:'SHA-256',iterations:600000,salt:encoder.encode(salt)
  },key,256);
  return Array.from(new Uint8Array(bits),b=>b.toString(16).padStart(2,'0')).join('');
}
function applicationId() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let id;
  do {
    id = Array.from({length:16},()=>alphabet[randomInt(32)]).join('').match(/.{4}/g).join('-');
  } while (!/[0-9]/.test(id) || !/[A-Z]/.test(id));
  return id;
}

export function accountHandler(secret,rpc,roster) {
  const mac = value=>createHmac('sha256',secret).update(value).digest('hex');
  return async req=>{
    if (req.method==='OPTIONS') return new Response(null,{headers});
    try {
      const action = new URL(req.url).pathname.split('/').pop();
      if (!['login','register','logout','door','session','redeem','password','clan','decisions'].includes(action)) return reply(404);
      if (req.method!=='POST') return reply(405);
      if (Number(req.headers.get('content-length'))>4000) return reply(413);
      const q = {action};
      if (action==='decisions') {
        const result=await rpc(q);
        return reply(result.status,result.data);
      }
      if (['logout','door','session','clan'].includes(action)) {
        const token=req.headers.get('x-account-session');
        if (!token || !/^[\w-]{43}$/.test(token)) return reply(401);
        q.hash=mac('session:'+token);
        if (action==='door' || action==='clan') {
          let data;
          try { data=await req.json(); } catch { return reply(400); }
          const clan = action==='clan';
          if (!clan) {
            q.topic=data?.topic===undefined ? 'general' : data.topic;
            if (!['general','meeting-corridor'].includes(q.topic)) return reply(400);
          }
          if (!clan && data?.op==='send') {
            if (typeof data.text!=='string' || !data.text.trim() || data.text.length>500) return reply(400);
            q.text=data.text.trim();
          } else if (['ban',clan?'remove':'reject'].includes(data?.op)) {
            if (typeof data.target!=='string' || !/^(?:[A-Z0-9]{4}-){3}[A-Z0-9]{4}$/.test(data.target)) return reply(400);
            q.target=data.target;
          } else if (data?.op!==(clan?'list':'read')) return reply(400);
          q.op=data.op;
          q.roster=await roster();
        }
        const result=await rpc(q);
        return reply(result.status,result.data);
      }
      let data;
      try { data=await req.json(); } catch { return reply(400); }
      if (action==='redeem') {
        if (typeof data?.code!=='string' || !/^[\w-]{43}$/.test(data.code)) return reply(400);
        q.invite=mac('invite:'+data.code);
        const link=await rpc({...q});
        if (link.status!==200) return reply(link.status);
        q.id=link.data.id;
        // Don't silently switch an already signed-in browser to a different player.
        if (data.current && data.current!==q.id) return reply(409);
      } else {
        q.id=action==='register' ? applicationId() : data?.id;
      }
      if (typeof q.id!=='string' || !/^(?:[A-Z0-9]{4}-){3}[A-Z0-9]{4}$/.test(q.id)) return reply(400);
      if (action==='register') {
        if (typeof data?.username!=='string' || !/^[A-Za-z0-9_]{1,30}$/.test(data.username)) return reply(400);
        q.username=data.username;
      }
      let pin;
      if (action==='password' || (action==='login' && data.password!==undefined)) {
        if (typeof data.password!=='string' || data.pin!==undefined) return reply(400);
        const password=data.password.normalize('NFC');
        const length=[...password].length;
        if (!password.trim() || length<15 || length>128) return reply(action==='password'?400:401);
        if (action==='password') {
          const token=req.headers.get('x-account-session');
          if (!token || !/^[\w-]{43}$/.test(token)) return reply(401);
          q.hash=mac('session:'+token);
        }
        // A unique salt derived from the server-generated account ID and secret.
        q.credential='password';
        q.verifier=await passwordVerifier(password,mac('password-salt:v1:'+q.id));
        if (action==='password') {
          const result=await rpc(q);
          return reply(result.status,result.data);
        }
      } else {
        pin=action==='login' ? data.pin : pinPair()+pinPair();
        if (typeof pin!=='string' || !/^(?:\d[a-z]){2}$/.test(pin)) return reply(401);
        q.verifier=mac('pin:'+q.id+':'+pin);
      }
      const session=random();
      q.hash=mac('session:'+session);
      const result=await rpc(q);
      if (result.status!==200) return reply(result.status);
      return reply(q.action==='register'?201:200,{
        id:q.id,username:result.data.username,token:session,expires:Date.now()+30*86400000,
        receiptSecret:mac('receipt:'+q.id),pin:action==='login'?undefined:pin
      });
    } catch { return reply(503); }
  };
}
