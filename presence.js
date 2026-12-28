// Activity is shared across visible Prestige pages. The server expires each
// session independently, so closing one tab cannot disconnect another.
(() => {
  const interval = 20000;
  const idle = 5*60*1000;
  let activity = Date.now();
  let last = -Infinity;
  let busy = false;
  const visible = () => !document.hidden && navigator.onLine!==false;

  async function pulse() {
    if (busy || !visible() || Date.now()-activity>=idle || Date.now()-last<interval) return;
    busy = true;
    last = Date.now();
    try {
      const user = await session('get');
      if (!visible() || !user?.token || user.expires<=Date.now()) return;
      await fetch(accountApi+'/presence',{
        method:'POST',headers:accountHeaders(user.token,user.id),
        credentials:'omit',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(8000)
      });
    } catch {
      // A failed heartbeat expires naturally and must never interrupt the page.
    } finally { busy = false; }
  }

  function active() {
    activity = Date.now();
    pulse();
  }
  function resume() {
    if (!visible()) return;
    last = -Infinity;
    active();
  }
  for (const event of ['pointerdown','keydown','scroll','touchstart']) {
    document.addEventListener(event,active,{capture:true,passive:true});
  }
  document.addEventListener('visibilitychange',resume);
  window.addEventListener('online',resume);
  window.addEventListener('pageshow',event=>{ if(event.persisted)resume(); });
  if (typeof BroadcastChannel==='function') {
    const changes = new BroadcastChannel('prestige.login');
    changes.onmessage = resume;
  }
  setInterval(pulse,5000);
  pulse();
})();
