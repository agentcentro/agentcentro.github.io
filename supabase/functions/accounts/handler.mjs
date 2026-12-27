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
      if (!['login','register','logout','door','session','redeem','guest'].includes(action)) return reply(404);
      if (req.method!=='POST') return reply(405);
      if (Number(req.headers.get('content-length'))>4000) return reply(413);
      const q = {action};
      if (['logout','door','session'].includes(action)) {
        const token=req.headers.get('x-account-session');
        if (!token || !/^[\w-]{43}$/.test(token)) return reply(401);
        q.hash=mac('session:'+token);
        if (action==='door') {
          let data;
          try { data=await req.json(); } catch { return reply(400); }
          if (data?.op==='send') {
            if (typeof data.text!=='string' || !data.text.trim() || data.text.length>500) return reply(400);
            q.text=data.text.trim();
          } else if (['ban','reject'].includes(data?.op)) {
            if (typeof data.target!=='string' || !/^(?:[A-Z0-9]{4}-){3}[A-Z0-9]{4}$/.test(data.target)) return reply(400);
            q.target=data.target;
          } else if (data?.op!=='read') return reply(400);
          q.op=data.op;
          q.roster=await roster();
        }
        const result=await rpc(q);
        return reply(result.status,result.data);
      }
      let data;
      try { data=await req.json(); } catch { return reply(400); }
      if (action==='guest') {
        // Guests get the usual rate-limited, PIN-backed account, never a
        // caller-supplied ID, name, or clan role.
        q.action='register';
        q.id=applicationId();
        const names=['Pixel','Moss','Echo','Nova','Ghost','Lucky','Cloud','Orbit'];
        q.username=names[randomInt(names.length)]+'_'+q.id.slice(0,4);
      } else if (action==='redeem') {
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
      const pin=action==='login' ? data.pin : pinPair()+pinPair();
      if (typeof pin!=='string' || !/^(?:\d[a-z]){2}$/.test(pin)) return reply(401);
      const session=random();
      q.verifier=mac('pin:'+q.id+':'+pin);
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
