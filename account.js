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
  const setup = find('#create-password');
  const newPassword = find('#new-password');
  const confirmPassword = find('#confirm-password');
  const savePassword = find('#save-password');
  const passwordStatus = find('#password-status');
  const passwordOwner = find('#password-owner');
  let setupToken;
  let attempt = 0;

  function clearSetup() {
    setup.hidden = true;
    newPassword.value = confirmPassword.value = passwordOwner.value = '';
    passwordStatus.textContent = '';
    setupToken = undefined;
  }
  function showSetup(user) {
    if (setupToken!==user?.token || !user?.token) clearSetup();
    if (!user?.token) return;
    setupToken = user.token;
    if (user.hasPassword) {
      setup.hidden = true;
      newPassword.value = confirmPassword.value = '';
      passwordStatus.dataset.state = 'saved';
      passwordStatus.textContent = 'Password set. You can sign in with your password or PIN.';
    } else if (user.hasPassword===false) {
      passwordOwner.value = user.id;
      setup.hidden = false;
      if (location.hash==='#create-password') {
        history.replaceState(history.state,'',location.pathname+location.search);
        setup.scrollIntoView?.({block:'center'});
        newPassword.focus();
      }
    }
  }

  setup.onsubmit = async event => {
    event.preventDefault();
    if (setup.hidden || savePassword.disabled || !setupToken) return;
    const token = setupToken;
    const value = newPassword.value.normalize('NFC');
    const length = [...value].length;
    passwordStatus.dataset.state = 'error';
    if (!value.trim() || length<15 || length>128) {
      passwordStatus.textContent = 'Choose a password with 15 to 128 characters.';
      newPassword.focus();
      return;
    }
    if (value!==confirmPassword.value.normalize('NFC')) {
      passwordStatus.textContent = 'Passwords do not match. Check the second entry.';
      confirmPassword.focus();
      return;
    }
    savePassword.disabled = true;
    passwordStatus.dataset.state = '';
    passwordStatus.textContent = 'Saving password…';
    try {
      const result=await createAccountPassword(value,passwordOwner.value);
      if (token!==setupToken) return;
      if (!result?.hasPassword) throw Error('Could not save your password. Try again.');
      showSetup({token,hasPassword:true});
      updates?.postMessage('changed');
    } catch (error) {
      if (token===setupToken) {
        passwordStatus.dataset.state = 'error';
        passwordStatus.textContent = error.message;
      }
    } finally { savePassword.disabled = false; }
  };

  function forgetPin() {
    panel.hidden = true;
    generated.textContent = owner.textContent = '';
  }
  find('#hide-pin').onclick = forgetPin;
  window.addEventListener('pagehide',forgetPin);
  window.addEventListener('pagehide',clearSetup);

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
      clearSetup();
      window.showClanAdmin?.(null);
      door.hidden = find('#details').hidden = true;
      usePin.hidden = true;
      form.hidden = notice.hidden = false;
      notice.textContent = 'Could not check your session. Reload to try again.';
      member.readOnly = false;
      return;
    }
    if (active !== attempt) return;
    const connected = Boolean(user?.token);
    const legacy = Boolean(user && !user.expired && !connected);
    find('#details').hidden = !legacy && !connected;
    window.showClanAdmin?.(connected ? user : null);
    showSetup(user);
    door.hidden = !connected;
    notice.hidden = connected;
    const showFallback = legacy && member.readOnly && !form.hidden && member.value===user.id;
    usePin.hidden = !legacy || showFallback;
    form.hidden = connected || (legacy && !showFallback);
    intro.textContent = legacy ? 'Use the PIN or password for this ID.' : normalIntro;
    warning.textContent = legacy ? 'Keep your password and PIN private.' : normalWarning;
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
      const raw = member.value.trim().toUpperCase();
      const id = /^[A-Z0-9]{16}$/.test(raw) ? raw.match(/.{4}/g).join('-') : raw;
      const user = await signInWithPin(id,password.value);
      await saveLogin(user);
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
