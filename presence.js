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

// Each open Prestige session can review requests, including in Door.
(() => {
  if (typeof verifyRequest!=='function') return;
  let busy=false, dialog, showing, lastNotification, notification;
  function dismiss() {
    dialog?.remove();
    notification?.close();
    showing=dialog=notification=null;
  }
  function show(user,request) {
    dismiss();
    showing=request.request;
    dialog=document.createElement('dialog');
    dialog.setAttribute('aria-labelledby','login-prompt-title');
    dialog.style.cssText='box-sizing:border-box;position:fixed;inset:0;margin:auto;width:min(410px,92vw);height:fit-content;padding:24px;border-radius:18px;border:1px solid #7c65b5;background:#171225;color:#fff;font:16px/1.5 system-ui;box-shadow:0 12px 80px #000b;text-align:left';
    dialog.innerHTML=`<h2 id="login-prompt-title" style="font-size:21px;margin:0 0 12px">Login detected. Is this you?</h2>
      <div></div><strong style="display:block;font:700 32px monospace;letter-spacing:4px;margin:16px 0"></strong>
      <div role="status" style="color:#ddd4ee;margin-bottom:18px">Choose Yes only if the other device shows this code. No blocks that browser for three days.</div>
      <div style="display:flex;gap:12px"><button type="button" style="flex:1;background:#392944;color:white;padding:12px;border:0;border-radius:10px">No</button>
      <button type="button" style="flex:1;background:#754edb;color:white;padding:12px;border:0;border-radius:10px">Yes</button></div>`;
    const panel=dialog;
    panel.querySelector('div').textContent='A new device wants to sign in as @'+user.username+'.';
    panel.querySelector('strong').textContent=request.code;
    panel.oncancel=event=>event.preventDefault();
    const buttons=panel.querySelectorAll('button');
    buttons.forEach((button,index)=>button.onclick=async()=>{
      if(busy) return;
      busy=true;
      buttons.forEach(b=>b.disabled=true);
      try {
        const saved=await session('get');
        if(saved?.token!==user.token) return dismiss();
        await verifyRequest({op:'answer',request:request.request,allow:index===1},user);
        dismiss();
      } catch(error) {
        if([401,410].includes(error.status)) dismiss();
        else panel.querySelector('[role=status]').textContent='Could not send your answer. Try again.';
      } finally {
        buttons.forEach(b=>b.disabled=false);
        busy=false;
      }
    });
    document.body.append(panel);
    panel.showModal();
    buttons[0].blur();
  }
  async function check() {
    if(busy || navigator.onLine===false) return;
    busy=true;
    try {
      const user=await session('get');
      if(!user?.token || user.expires<=Date.now()) return dismiss();
      const request=await verifyRequest({op:'inbox'},user);
      if(!request?.request) return dismiss();
      if(showing!==request.request) show(user,request);
      if(document.hidden && lastNotification!==showing && window.Notification?.permission==='granted') {
        lastNotification=showing;
        notification=new Notification('Login detected. Is this you?',{body:'Open Prestige to review this request.',tag:'prestige-login'});
        notification.onclick=()=>window.focus();
      }
    } catch(error) {
      if(error.status===401) dismiss();
    } finally {busy=false;}
  }
  document.addEventListener('visibilitychange',check);
  window.addEventListener('pageshow',check);
  window.addEventListener('pagehide',dismiss);
  setInterval(check,10000);
})();
