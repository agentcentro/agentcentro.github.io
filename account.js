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
  let attempt = 0;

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
      door.hidden = find('#details').hidden = true;
      form.hidden = notice.hidden = false;
      notice.textContent = 'Could not check your session. Reload to retry or sign in with your PIN.';
      member.readOnly = false;
      return;
    }
    if (active !== attempt) return;
    const connected = Boolean(user?.token);
    const legacy = Boolean(user && !user.expired && !connected);
    find('#details').hidden = !legacy && !connected;
    door.hidden = !connected;
    form.hidden = notice.hidden = connected;
    intro.textContent = legacy ? 'Enter the PIN issued for this ID once. Your saved application will stay on this browser.' : normalIntro;
    warning.textContent = legacy ? 'If you haven’t received a PIN, ask the clan owner for one privately.' : normalWarning;
    submit.textContent = legacy ? 'Connect account' : 'Sign In';
    member.readOnly = legacy;
    if (user && !connected) member.value = user.id;
    if (!connected) notice.textContent = legacy ? 'This browser has your application. Connect it to use Door.' :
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
  if (updates) updates.onmessage = load;
  watchPending(() => !refresh.disabled && ['Pending','Status unavailable'].includes(status.dataset.state), load);
  window.addEventListener('pageshow', event => { if (event.persisted) load(); });
  load();
})();
