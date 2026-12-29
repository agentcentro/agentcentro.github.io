(() => {
  const find = selector => document.querySelector(selector);
  const status = find('#membership');
  const refresh = find('#refresh');
  const draft = find('#retry-email');
  const updates = typeof BroadcastChannel === 'function' ? new BroadcastChannel('prestige.login') : null;
  const member = find('#member-id');
  const notice = find('#notice');
  const door = find('#account-door');
  const usePin = find('#use-pin');
  const panel = find('#new-pin');
  const generated = find('#generated-pin');
  const owner = find('#pin-owner');
  let attempt = 0;
  const verify=find('#verify-form');
  const loginName=find('#login-name');
  const chooseId=find('#choose-id');
  const verifyId=find('#verify-id');
  const match=find('#match');
  const cancel=find('#cancel-verify');
  const recovery=find('#recovery-toggle');
  const send=verify.querySelector('button');
  let generation=0, timer;
  function stopWaiting() {
    generation++;
    if(timer) clearTimeout(timer);
    match.hidden=cancel.hidden=true;
    match.textContent='';
    loginName.disabled=verifyId.disabled=send.disabled=recovery.disabled=false;
  }
  cancel.onclick=()=>{
    stopWaiting();
    notice.textContent='Stopped waiting. The request expires in five minutes.';
  };
  loginName.oninput=()=>{chooseId.hidden=true;verifyId.required=false;verifyId.value='';};
  recovery.onclick=()=>{
    verify.hidden=!verify.hidden;
    form.hidden=!verify.hidden;
    recovery.textContent=verify.hidden?'Use username verification':'No signed-in devices? Use your PIN';
    notice.textContent='Sign in to Prestige.';
    (verify.hidden?member:loginName).focus();
  };
  verify.onsubmit=async event=>{
    event.preventDefault();
    if (send.disabled) return;
    const current=++generation;
    const username=loginName.value.trim();
    const id=verifyId.value.trim().toUpperCase() || undefined;
    loginName.disabled=verifyId.disabled=send.disabled=recovery.disabled=true;
    notice.textContent='Requesting approval…';
    function failed(error) {
      if(current!==generation) return;
      stopWaiting();
      if(error.status===409) {
        chooseId.hidden=false;
        verifyId.required=true;
        verifyId.focus();
      }
      notice.textContent=error.message || 'Could not verify this login.';
    }
    try {
      const request=await verifyRequest({op:'start',username,id});
      if(current!==generation) return;
      match.textContent=request.code;
      match.hidden=cancel.hidden=false;
      notice.textContent='Waiting for approval. Match this code on a signed-in device within five minutes.';
      async function poll() {
        if(current!==generation) return;
        try {
          if(Date.now()>=Date.parse(request.expires)) throw Error('This request expired. Tap Verify to try again.');
          const user=await verifyRequest({op:'poll',ticket:request.ticket});
          if(current!==generation) return;
          if(!user) {timer=setTimeout(poll,3000);return;}
          await saveLogin(await accountSession(user));
          stopWaiting();
          updates?.postMessage('changed');
          await load();
        } catch(error) {
          if(current===generation && error instanceof TypeError) timer=setTimeout(poll,5000);
          else failed(error);
        }
      }
      timer=setTimeout(poll,2500);
    } catch(error) {failed(error);}
  };

  function forgetPin() {
    panel.hidden = true;
    generated.textContent = owner.textContent = '';
  }
  find('#hide-pin').onclick = forgetPin;
  window.addEventListener('pagehide',forgetPin);
  window.addEventListener('pagehide',stopWaiting);

  async function load() {
    const active = ++attempt;
    refresh.disabled = true;
    draft.hidden = find('#delivery').hidden = true;
    draft.removeAttribute('href');
    status.textContent = 'Checking…';
    status.dataset.state = '';
    let user;
    try {
      user = await savedAccount({verify:true});
    } catch {
      if (active !== attempt) return;

      window.showClanAdmin?.(null);
      door.hidden = find('#details').hidden = true;
      usePin.hidden = true;
      form.hidden = true;
      notice.hidden = false;
      notice.textContent = 'Could not check your session. Reload to try again.';
      member.readOnly = false;
      return;
    }
    if (active !== attempt) return;
    const connected = Boolean(user?.token);
    const legacy = Boolean(user && !user.expired && !connected);
    find('#details').hidden = !legacy && !connected;
    window.showClanAdmin?.(connected ? user : null);

    door.hidden = !connected;
    notice.hidden = connected;
    stopWaiting();
    verify.hidden=recovery.hidden=find('#join-link').hidden=connected;
    usePin.hidden=!legacy;
    form.hidden=true;
    recovery.hidden=legacy || connected;
    recovery.textContent='No signed-in devices? Use your PIN';
    if(legacy) loginName.value=user.username;
    member.readOnly = legacy;
    if (user && !connected) member.value = user.id;
    if (!connected) notice.textContent = legacy ? 'This saved application is only on this device. Sign in to use Door.' :
      user?.expired ? 'Your session ended. Sign in again to continue.' : 'Sign in to Prestige.';
    if (!legacy && !connected) {
      return;
    }
    find('#username').textContent = '@' + user.username;
    find('#identifier').textContent = user.id;
    const state = await membershipStatus(user).catch(() => 'Status unavailable');
    if (active !== attempt) return;
    status.textContent = status.dataset.state = state;
    if (state === 'Rejected' || state === 'BANNED!') door.hidden = true;
    refresh.disabled = false;
    find('#reapply').hidden = state !== 'Rejected';
    if (['Accepted','Rejected'].includes(state) && localStorage.getItem(pendingKey) === user.id) localStorage.removeItem(pendingKey);
    if (state === 'Pending' && user.profile && !localStorage.getItem('prestige.sent.' + user.id)) {
      draft.href = emailDraft(applicationMessage(user),user.id);
      draft.hidden = find('#delivery').hidden = false;
    }
  }
  const form = find('#login');
  const recoveryPin = find('#member-password');
  const submit = form.querySelector('button');
  usePin.onclick = () => {
    usePin.hidden = true;
    form.hidden = false;
    verify.hidden=true;
    recoveryPin.focus();
  };
  form.onsubmit = async event => {
    event.preventDefault();
    if (submit.disabled) return;
    submit.disabled = true;
    notice.textContent = 'Signing in…';
    try {
      const raw = member.value.trim().toUpperCase();
      const id = /^[A-Z0-9]{16}$/.test(raw) ? raw.match(/.{4}/g).join('-') : raw;
      const user = await signInWithPin(id,recoveryPin.value);
      await saveLogin(user);
      updates?.postMessage('changed');
      form.reset();
      await load();
    } catch (error) {
      notice.textContent = error instanceof DOMException || error instanceof ReferenceError
        ? 'Allow site storage in this browser to stay signed in.' : error.message;
    } finally {
      recoveryPin.value = '';
      submit.disabled = false;
    }
  };
  refresh.onclick = load;
  const logout = find('#logout');
  logout.onclick = async () => {
    if (logout.disabled) return;
    logout.disabled = true;
    try {
      const saved = await session('get');
      await releaseSession(saved);
      await session('delete');
      window.showClanAdmin?.(null);
      updates?.postMessage('changed');
      location.replace('/');
    } catch {
      find('#notice').hidden = false;
      find('#notice').textContent = 'Could not confirm sign-out. Check your connection and browser storage, then try again.';
    } finally {
      logout.disabled = false;
    }
  };
  if (updates) updates.onmessage = () => { forgetPin(); load(); };
  watchPending(() => !refresh.disabled && ['Pending','Guest','Accepted','Status unavailable'].includes(status.dataset.state), load);
  window.addEventListener('pageshow', event => { if (event.persisted) load(); });
  async function openAccount() {
    if (!location.hash?.startsWith('#welcome=')) return load();
    const code = location.hash.slice('#welcome='.length);
    history.replaceState(history.state,'',location.pathname+location.search);
    notice.textContent = 'Signing you in…';
    try {
      const previous = await session('get');
      const current = previous?.token && previous.expires > Date.now() ? previous.id : undefined;
      const user = await pinRequest('redeem',{code,current});
      generated.textContent = user.pin;
      owner.textContent = user.id;
      panel.hidden = false;
      await saveLogin(await accountSession(user));
      updates?.postMessage('changed');
      await load();
    } catch (error) {
      await load();
      notice.hidden = false;
      notice.textContent = !panel.hidden ? 'Save your new PIN. Allow browser storage to stay signed in.' :
        error instanceof DOMException ? 'Allow browser storage, then open your link again.' : error.message;
    }
  }
  openAccount();
})();
