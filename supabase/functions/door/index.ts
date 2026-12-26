import { doorHandler } from './handler.mjs';

const url = Deno.env.get('SUPABASE_URL')!;
const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const secret = Deno.env.get('DOOR_SECRET') || key;
Deno.serve(doorHandler(secret, async (q: unknown) => {
  const result = await fetch(url+'/rest/v1/rpc/prestige_door_request',{
    method:'POST',
    headers:{apikey:key, Authorization:'Bearer '+key, 'Content-Type':'application/json'},
    body:JSON.stringify({q})
  });
  if (!result.ok) throw Error('Door database unavailable');
  return result.json();
}));
