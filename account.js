(() => {
  const find = selector => document.querySelector(selector);
  const status = find('#membership');
  const refresh = find('#refresh');
  const draft = find('#retry-email');
  const updates = typeof BroadcastChannel === 'function' ? new BroadcastChannel('prestige.login') : null;
  const member = find('#member-id');
  const notice = find('#notice');
  const intro = find('#login-intro');
  const normalIntro = intro.textContent;
  const warning = find('#password-warning');
  const normalWarning = warning.textContent;
  const door = find('#account-door');
  const usePin = find('#use-pin');
  const panel = find('#new-pin');
  const generated = find('#generated-pin');
  const owner = find('#pin-owner');
  let attempt = 0;

  function forgetPin() {
    panel.hidden = true;
    generated.textContent = owner.textContent = '';
  }
  find('#hide-pin').onclick = forgetPin;
  window.addEventListener('pagehide',forgetPin);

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
      find('#details').hidden = true;
      usePin.hidden = true;
      form.hidden = notice.hidden = false;
      notice.textContent = 'Could not check your session. Reload to retry or sign in with your PIN.';
      member.readOnly = false;
      return;
    }
    if (active !== attempt) return;
    const connected = Boolean(user?.token);
    const legacy = Boolean(user && !user.expired && !connected);
    find('#details').hidden = !legacy && !connected;
    door.hidden = false;
    notice.hidden = connected;
    const showFallback = legacy && member.readOnly && !form.hidden && member.value===user.id;
    usePin.hidden = !legacy || showFallback;
    form.hidden = connected || (legacy && !showFallback);
    intro.textContent = legacy ? 'Use the private PIN for this ID.' : normalIntro;
    warning.textContent = legacy ? 'Keep your PIN private.' : normalWarning;
    member.readOnly = legacy;
    if (user && !connected) member.value = user.id;
    if (!connected) notice.textContent = legacy ? 'Your application is saved. You can chat in Door right away.' :
      user?.expired ? 'You can still chat as a guest. Sign in to use your clan name.' : 'Chat right away or sign in to use your clan name.';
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
  const password = find('#member-password');
  const submit = form.querySelector('button');
  usePin.onclick = () => {
    usePin.hidden = true;
    form.hidden = false;
    password.focus();
  };
  form.onsubmit = async event => {
    event.preventDefault();
    if (submit.disabled) return;
    submit.disabled = true;
    notice.textContent = 'Signing in…';
    try {
      const id = member.value.trim().toUpperCase();
      if (member.readOnly && !/^([0-9][a-z]){2}$/i.test(password.value.trim())) {
        throw Error('Use the four-character PIN issued for this ID.');
      }
      const user = await signInWithPin(id,password.value);
      await session('put',user);
      updates?.postMessage('changed');
      form.reset();
      await load();
    } catch (error) {
      notice.textContent = error instanceof DOMException || error instanceof ReferenceError
        ? 'Allow site storage in this browser to stay signed in.' : error.message;
    } finally {
      password.value = '';
      submit.disabled = false;
    }
  };
  refresh.onclick = load;
  find('#logout').onclick = async () => {
    try {
      const saved = await session('get');
      await session('delete');
      if (saved?.token) await fetch(accountApi+'/logout',{
        method:'POST',headers:accountHeaders(saved.token,saved.id),signal:AbortSignal.timeout(3000)
      }).catch(()=>null);
      updates?.postMessage('changed');
      location.replace('/');
    } catch {
      find('#notice').hidden = false;
      find('#notice').textContent = 'Sign-out failed. Allow site storage and try again.';
    }
  };
  if (updates) updates.onmessage = () => { forgetPin(); load(); };
  watchPending(() => !refresh.disabled && ['Pending','Status unavailable'].includes(status.dataset.state), load);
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
      await session('put',await accountSession(user));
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
