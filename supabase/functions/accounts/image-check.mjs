// Called only after Supabase authorizes the sender and reserves a daily slot.
// Use only the free moderation endpoint. No paid vision calls or retries.
export function imageReviewer(key, request=fetch) {
  if (!key) return null;
  return async image=>{
    const response=await request('https://api.openai.com/v1/moderations',{
      method:'POST',redirect:'error',signal:AbortSignal.timeout(12000),
      headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},
      body:JSON.stringify({
        model:'omni-moderation-latest',
        input:[{type:'image_url',image_url:{url:image}}]
      })
    });
    if (!response.ok) throw Error('Image review unavailable');
    const result=(await response.json()).results?.[0];
    const categories=result?.categories;
    if (typeof result?.flagged!=='boolean' || !categories ||
        typeof categories.sexual!=='boolean' || typeof categories.violence!=='boolean' ||
        typeof categories['violence/graphic']!=='boolean' ||
        Object.values(categories).some(value=>typeof value!=='boolean')) {
      throw Error('Incomplete image review');
    }
    // A general violence flag alone is common for ordinary Roblox gameplay.
    // Graphic violence and all other flags still block the upload.
    if (Object.entries(categories).some(([name,flag])=>flag && name!=='violence')) return false;
    return !result.flagged || categories.violence;
  };
}
