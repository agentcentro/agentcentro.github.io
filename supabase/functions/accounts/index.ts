import { accountHandler } from './handler.mjs';

const url = Deno.env.get('SUPABASE_URL')!;
const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const secret = Deno.env.get('ACCOUNT_SECRET') || key;
let cached: Record<string,string|null>;
let refreshAt = 0;
async function roster() {
  if (Date.now()<refreshAt) return cached;
  const root='https://raw.githubusercontent.com/agentcentro/agentcentro.github.io/main/';
  const [members,decisions,page]=await Promise.all(
    ['members.txt','decisions.txt','unauthID.html'].map(async file=>{
      const response=await fetch(root+file+'?check='+Math.floor(Date.now()/30000),{signal:AbortSignal.timeout(5000)});
      if (!response.ok) throw Error('Roster unavailable');
      return response.text();
    })
  );
  const ids=page.match(/<script[^>]*id="ids"[^>]*>([^<]*)<\/script>/);
  if (!ids) throw Error('Missing restricted IDs');
  const list: Record<string,string|null>=Object.create(null);
  for (const line of members.split(/\r?\n/)) {
    const [id,name]=line.split(' | ');
    if (name) list[id]=name;
  }
  for (const line of decisions.split(/\r?\n/)) {
    const [id,state]=line.split(' | ');
    if (state==='Rejected' || state==='BANNED!') list[id]=null;
  }
  for (const id of ids[1].trim().split(/\s+/)) if (id) list[id]=null;
  cached=list;
  refreshAt=Date.now()+30000;
  return cached;
}

Deno.serve(accountHandler(secret, async (q: {action:string}) => {
  const rpc=q.action==='verify' ? 'prestige_verify' :
    q.action==='voice' ? 'prestige_voice' :
    q.action==='door' ? 'prestige_door' :
    q.action==='presence' ? 'prestige_presence' :
    ['clan','decisions'].includes(q.action) ? 'prestige_clan' :
    q.action==='redeem' ? 'prestige_redeem' :
    q.action==='session' ? 'prestige_session' : 'prestige_account_request';
  const result = await fetch(url+'/rest/v1/rpc/'+rpc,{
    method:'POST',
    headers:{apikey:key, Authorization:'Bearer '+key, 'Content-Type':'application/json'},
    body:JSON.stringify({q})
  });
  if (!result.ok) throw Error('Account database unavailable');
  return result.json();
},roster));
