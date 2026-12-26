(() => {
  const find = selector => document.querySelector(selector);
  const status = find('#membership');
  const refresh = find('#refresh');
  const draft = find('#retry-email');
  const updates = typeof BroadcastChannel === 'function' ? new BroadcastChannel('prestige.login') : null;
  let attempt = 0;

  async function load() {
    const active = ++attempt;
    refresh.disabled = true;
    draft.hidden = find('#delivery').hidden = true;
    draft.removeAttribute('href');
    status.textContent = 'Checking…';
    status.dataset.state = '';
    const user = await savedAccount().catch(() => null);
    if (active !== attempt) return;
    find('#details').hidden = !user;
    form.hidden = find('#notice').hidden = !!user;
    if (!user) {
      find('#notice').textContent = 'Sign in to Prestige.';
      return;
    }
    find('#username').textContent = '@' + user.username;
    find('#identifier').textContent = user.id;
    const state = await membershipStatus(user).catch(() => 'Status unavailable');
    if (active !== attempt) return;
    if (user.token && location.search === '?next=door') {
      location.replace('/door');
      return;
    }
    status.textContent = status.dataset.state = state;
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
    const notice = find('#notice');
    notice.textContent = 'Signing in…';
    try {
      const id = find('#member-id').value.trim().toUpperCase();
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
      if (saved?.token) await fetch('/api/door/logout',{
        method:'POST',headers:{Authorization:'Bearer '+saved.token},signal:AbortSignal.timeout(3000)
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
