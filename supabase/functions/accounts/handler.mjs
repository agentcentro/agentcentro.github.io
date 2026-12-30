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
const profileBodyLimit = 48*1024;
const gifLimit = 2*1024*1024;
const imageBodyLimit = Math.ceil(gifLimit/3)*4+8192;
const profileId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// Check the actual byte count even when the browser doesn't send Content-Length.
async function doorBody(req,maxBytes=imageBodyLimit) {
  let size=0;
  const decoder=new TextDecoder('utf-8',{fatal:true});
  let json='';
  for await (const chunk of req.body) {
    size+=chunk.length;
    if (size>maxBytes) return null;
    json+=decoder.decode(chunk,{stream:true});
  }
  const data=JSON.parse(json+decoder.decode());
  const limit=data?.op==='signal' ? 16384 : data?.op==='profile' ? profileBodyLimit :
    data?.op==='send' && data.image!==undefined ? imageBodyLimit : 4000;
  if (size>limit) return null;
  return {data};
}

// Walk GIF blocks without rendering frames or discarding animation.
function validGif(url) {
  const prefix='data:image/gif;base64,';
  if (typeof url!=='string' || !url.startsWith(prefix)) return false;
  const encoded=url.slice(prefix.length);
  let bytes;
  try { bytes=atob(encoded); } catch { return false; }
  if (bytes.length>gifLimit || btoa(bytes)!==encoded || !/^GIF8[79]a/.test(bytes)) return false;
  const byte=i=>bytes.charCodeAt(i);
  const word=i=>byte(i)+256*byte(i+1);
  const palette=flags=>flags&128 ? 6<<(flags&7) : 0;
  const width=word(6), height=word(8);
  if (!width || !height || width>1280 || height>1280) return false;
  let i=13+palette(byte(10)), frames=0;
  while (i<bytes.length) {
    const tag=byte(i++);
    if (tag===0x3b) return frames>0 && i===bytes.length;
    if (tag===0x21) {
      i++; // Extension label
    } else if (tag===0x2c) {
      const w=word(i+4), h=word(i+6);
      if (!w || !h || word(i)+w>width || word(i+2)+h>height || ++frames>300) return false;
      i+=9+palette(byte(i+8));
      const codeSize=byte(i++);
      if (codeSize<2 || codeSize>8 || !byte(i)) return false;
    } else return false;
    while (i<bytes.length && byte(i)) i+=1+byte(i);
    i++; // Sub-block terminator
  }
  return false;
}

// Accept small square avatars or a single bounded chat JPEG.
// Read dimensions from the frame header, never from client-supplied metadata.
function validJpeg(url,chat=false) {
  if (url===null) return !chat;
  const prefix='data:image/jpeg;base64,';
  if (typeof url!=='string' || !url.startsWith(prefix)) return false;
  const encoded=url.slice(prefix.length);
  let bytes;
  try { bytes=atob(encoded); } catch { return false; }
  if (bytes.length>(chat ? 144*1024 : 32768) || btoa(bytes)!==encoded || !bytes.startsWith('\xff\xd8')) return false;
  const byte=i=>bytes.charCodeAt(i);
  const word=i=>byte(i)*256+byte(i+1);
  let frame=false, scan=false, quantization=false, huffman=false;
  let i=2;
  while (i<bytes.length) {
    if (byte(i++)!==0xff) return false;
    while (byte(i)===0xff) i++;
    const marker=byte(i++);
    if (marker===0xd9) return scan && i===bytes.length;
    const length=word(i);
    if (!(length>=2 && i+length<=bytes.length)) return false;
    if (marker===0xc0 || marker===0xc2) {
      const height=word(i+3), width=word(i+5);
      if (frame || byte(i+2)!==8 ||
        (chat ? Math.min(width,height)<1 || Math.max(width,height)>1024 : height!==width || width<128 || width>256) ||
        ![1,3].includes(byte(i+7)) || length!==8+3*byte(i+7)) return false;
      frame=true;
    } else if (marker===0xdb) quantization=true;
    else if (marker===0xc4) huffman=true;
    else if (marker===0xda) {
      if (!frame || !quantization || !huffman || length<8) return false;
      scan=true;
      i+=length;
      const start=i;
      // Skip compressed pixels, including byte stuffing and restart markers.
      while (i<bytes.length) {
        if (byte(i)!==0xff) i++;
        else if (byte(i+1)===0 || (byte(i+1)>=0xd0 && byte(i+1)<=0xd7)) i+=2;
        else break;
      }
      if (i===start) return false;
      continue;
    } else if (!(marker>=0xe0 && marker<=0xef) && marker!==0xdd && marker!==0xfe) return false;
    i+=length;
  }
  return false;
}

function applicationId() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let id;
  do {
    id = Array.from({length:16},()=>alphabet[randomInt(32)]).join('').match(/.{4}/g).join('-');
  } while (!/[0-9]/.test(id) || !/[A-Z]/.test(id));
  return id;
}

// Only public profile fields are needed before signup. Never forward account headers.
export async function robloxLookup(username,request=fetch) {
  if (typeof username!=='string' || !/^[A-Za-z0-9_]{1,30}$/.test(username)) return reply(400);
  try {
    const response=await request('https://users.roblox.com/v1/usernames/users',{
      method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({usernames:[username],excludeBannedUsers:false}),
      signal:AbortSignal.timeout(4500),redirect:'error'
    });
    if (!response.ok) return reply(response.status===429 ? 429 : 502);
    const {data}=await response.json();
    if (!Array.isArray(data)) return reply(502);
    if (!data.length) return reply(200,{data:[]});
    const user=data[0];
    if (!Number.isSafeInteger(user?.id) || user.id<=0 ||
        user.name?.toLowerCase()!==username.toLowerCase()) return reply(502);
    return reply(200,{data:[{id:user.id,name:user.name,
      displayName:typeof user.displayName==='string' ? user.displayName : user.name}]});
  } catch { return reply(502); }
}

const validSecret = value=>typeof value==='string' && /^[a-f0-9]{64}$/.test(value);
export async function verifyLogin(data,token,mac,rpc) {
  const op=data?.op;
  const q={action:'verify',op};
  let ticket,session;
  if (op==='start' || op==='poll') {
    if (!validSecret(data.device)) return reply(400);
    q.device=mac('device:'+data.device);
    if (op==='start') {
      if (typeof data.username!=='string' || !/^[A-Za-z0-9_]{1,30}$/.test(data.username)) return reply(400);
      q.username=data.username;
      if (data.id) {
        if (typeof data.id!=='string' || !/^(?:[A-Z0-9]{4}-){3}[A-Z0-9]{4}$/.test(data.id)) return reply(400);
        q.id=data.id;
      }
      ticket=random();
      q.ticket=mac('ticket:'+ticket);
      q.code=String(randomInt(100000,1000000));
    } else {
      if (typeof data.ticket!=='string' || !/^[a-zA-Z0-9_-]{43}$/.test(data.ticket)) return reply(400);
      q.ticket=mac('ticket:'+data.ticket);
      session=random();
      q.hash=mac('session:'+session);
    }
  } else if (op==='inbox' || op==='answer') {
    if (!token || !/^[a-zA-Z0-9_-]{43}$/.test(token) || typeof data.id!=='string') return reply(401);
    q.hash=mac('session:'+token);
    q.id=data.id;
    if (op==='answer') {
      if (typeof data.allow!=='boolean' || typeof data.request!=='string' || !profileId.test(data.request)) return reply(400);
      q.request=data.request;
      q.allow=data.allow;
    }
  } else return reply(400);
  const result=await rpc(q);
  if (result.status!==200) return reply(result.status,result.data);
  if (op==='start') return reply(200,{...result.data,ticket});
  if (op==='poll') return reply(200,{...result.data,token:session,expires:Date.now()+30*86400000,
    receiptSecret:mac('receipt:'+result.data.id)});
  return reply(200,result.data);
}

export function accountHandler(secret,rpc,roster) {
  const mac = value=>createHmac('sha256',secret).update(value).digest('hex');
  return async req=>{
    if (req.method==='OPTIONS') return new Response(null,{headers});
    try {
      const action = new URL(req.url).pathname.split('/').pop();
      if (!['login','register','logout','door','voice','presence','session','redeem','verify','clan','decisions','roblox'].includes(action)) return reply(404);
      if (req.method!=='POST') return reply(405);
      if (Number(req.headers.get('content-length'))>(action==='door'?imageBodyLimit:action==='voice'?16384:4000)) return reply(413);
      const q = {action};
      if (action==='verify') {
        let body;
        try { body=await doorBody(req,1024); } catch { return reply(400); }
        if (!body) return reply(400);
        return await verifyLogin(body.data,req.headers.get('x-account-session'),mac,rpc);
      }
      if (action==='roblox') {
        let data;
        try { data=(await doorBody(req,256))?.data; } catch { return reply(400); }
        return robloxLookup(data?.username);
      }
      if (action==='decisions') {
        const result=await rpc(q);
        return reply(result.status,result.data);
      }
      if (['logout','door','voice','presence','session','clan'].includes(action)) {
        const token=req.headers.get('x-account-session');
        if (!token || !/^[\w-]{43}$/.test(token)) return reply(401);
        q.hash=mac('session:'+token);
        if (action==='voice') {
          const body=await doorBody(req,16384).catch(()=>null);
          const data=body?.data;
          if (!['join','poll','leave','signal'].includes(data?.op)) return reply(400);
          q.op=data.op;
          if (q.op!=='join') {
            if (typeof data.call!=='string' || !profileId.test(data.call)) return reply(400);
            q.call=data.call;
          }
          if (q.op==='poll') {
            if (typeof data.muted!=='boolean') return reply(400);
            q.muted=data.muted;
          }
          if (q.op==='signal') {
            const {type,sdp}=data.description || {};
            if (typeof data.to!=='string' || !profileId.test(data.to) ||
                !['offer','answer'].includes(type) || typeof sdp!=='string' ||
                !sdp.startsWith('v=0\r\n') || !/^m=audio /m.test(sdp) ||
                /^m=(?!audio )/m.test(sdp)) return reply(400);
            q.to=data.to;
            q.description={type,sdp};
          }
          if (q.op!=='leave') q.roster=await roster();
        }
        if (action==='door' || action==='clan') {
          let data;
          const clan = action==='clan';
          try {
            if (clan) data=await req.json();
            else {
              const body=await doorBody(req);
              if (!body) return reply(413);
              data=body.data;
            }
          } catch { return reply(400); }
          if (!clan) {
            q.topic=data?.topic===undefined ? 'general' : data.topic;
            if (!['general','meeting-corridor'].includes(q.topic)) return reply(400);
            if (data?.knownImages!==undefined) {
              const ids=data.knownImages;
              if (!Array.isArray(ids) || ids.length>60 ||
                !ids.every(id=>typeof id==='string' && /^[0-9]{1,19}$/.test(id))) return reply(400);
              q.knownImages=ids;
            }
            if (data?.knownProfiles!==undefined) {
              const ids=data.knownProfiles;
              if (!Array.isArray(ids) || ids.length>61 ||
                !ids.every(id=>typeof id==='string' && profileId.test(id))) return reply(400);
              q.knownProfiles=ids;
            }
            if (data?.knownAvatars!==undefined) {
              const ids=data.knownAvatars;
              if (!Array.isArray(ids) || ids.length>61 || !ids.every(id=>typeof id==='string' && profileId.test(id))) return reply(400);
              q.knownAvatars=ids;
            }
          }
          if (!clan && data?.op==='set_voice') {
            if (typeof data.enabled!=='boolean') return reply(400);
            q.enabled=data.enabled;
          } else if (!clan && data?.op==='profile') {
            if (typeof data.displayName!=='string' || typeof data.bio!=='string') return reply(400);
            q.displayName=data.displayName.trim().normalize('NFC');
            q.bio=data.bio.trim().normalize('NFC');
            if ([...q.displayName].length>32 || [...q.bio].length>160 ||
              /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}\u202a-\u202e\u2066-\u2069]/u.test(q.displayName) ||
              /[\u0000\p{Cs}]/u.test(q.bio) || !validJpeg(data.avatar)) return reply(400);
            q.avatar=data.avatar;
          } else if (!clan && data?.op==='send') {
            if (typeof data.text!=='string' || data.text.length>500) return reply(400);
            if (data.image!==undefined) {
              if (!validJpeg(data.image,true) && !validGif(data.image)) return reply(400);
              q.image=data.image;
            } else if (!data.text.trim()) return reply(400);
            q.text=data.text.trim() || '[Image]';
          } else if (!clan && ['delete','delete_image','react'].includes(data?.op)) {
            if (!Number.isSafeInteger(data.seq) || data.seq<1) return reply(400);
            q.seq=data.seq;
            if (data.op==='react') {
              if (typeof data.active!=='boolean' || typeof data.emoji!=='string' ||
                  !/^\p{Extended_Pictographic}\uFE0F?$/u.test(data.emoji)) return reply(400);
              q.emoji=data.emoji.replace('\uFE0F','');
              q.active=data.active;
            }
          } else if (['guest','restore'].includes(data?.op) || (clan ? ['ban','remove','role'] : ['ban','reject','mute','unmute']).includes(data?.op)) {
            if (typeof data.target!=='string' || !/^(?:[A-Z0-9]{4}-){3}[A-Z0-9]{4}$/.test(data.target)) return reply(400);
            q.target=data.target;
            if (data.op==='role') {
              const role=data.role;
              q.role=null;
              if (role!==null) {
                if (typeof role?.name!=='string' || !/^[a-z][a-z0-9_-]{0,23}$/.test(role.name)) return reply(400);
                q.role={name:role.name};
                if (role.label!==undefined) {
                  if (typeof role.label!=='string' || !role.label.trim() || [...role.label].length>20 ||
                      /[\p{C}\p{Zl}\p{Zp}]/u.test(role.label) || !['heart','star','crown','diamond'].includes(role.icon)) return reply(400);
                  q.role.label=role.label.trim();
                  q.role.icon=role.icon;
                }
              }
            }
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
      if (data?.password!==undefined) return reply(400);
      const pin=action==='login' ? data.pin : pinPair()+pinPair();
      if (typeof pin!=='string' || !/^(?:[0-9][a-z]){2}$/.test(pin)) return reply(401);
      if (action==='login' && validSecret(data.device)) q.device=mac('device:'+data.device);
      q.verifier=mac('pin:'+q.id+':'+pin);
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
