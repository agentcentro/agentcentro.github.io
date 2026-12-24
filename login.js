(() => {
  const dialog = document.querySelector('#account');
  const open = document.querySelector('#sign-in');
  const form = document.querySelector('#login');
  const id = document.querySelector('#member-id');
  const password = document.querySelector('#member-password');
  const status = document.querySelector('#account-status');
  const submit = form.querySelector('button');
  let receipt;
  let attempt = 0;
  const updates = typeof BroadcastChannel === 'function' ? new BroadcastChannel('prestige.login') : null;

  function reset() {
    attempt++;
    receipt = null;
    form.hidden = false;
    submit.disabled = false;
    open.textContent = 'Sign In';
    status.textContent = '';
    form.reset();
  }

  function show() {
    if (receipt) {
      location.href = 'account.html';
      return;
    }
    dialog.showModal();
    id.focus();
  }
  open.addEventListener('click', show);
  dialog.querySelector('.menu-close').onclick = () => dialog.close();
  dialog.onclose = () => { if (!receipt) reset(); };
  async function restore() {
    const active = ++attempt;
    try {
      const result = await savedAccount();
      if (active !== attempt) return;
      reset();
      if (result) showAccount(result);
    } catch {
      if (active === attempt) reset();
    }
  }

  function showAccount(result) {
    receipt = result;
    password.value = '';
    form.hidden = true;
    open.textContent = 'Account';
    if (dialog.open) location.href = 'account.html';
  }
  if (updates) updates.onmessage = restore;
  window.addEventListener('pageshow', event => { if (event.persisted) restore(); });
  form.onsubmit = async event => {
    event.preventDefault();
    if (submit.disabled) return;
    const active = ++attempt;
    submit.disabled = true;
    status.textContent = 'Unlocking receipt...';
    try {
      const result = await unlockReceipt(id.value.trim().toUpperCase(),password.value);
      if (active !== attempt) return;
      await session('put',result);
      updates?.postMessage('changed');
      if (active === attempt) showAccount(result);
      else restore();
    } catch (error) {
      if (active !== attempt) return;
      password.value = '';
      submit.disabled = false;
      status.textContent = error instanceof DOMException || error instanceof ReferenceError
        ? 'Allow site storage in this browser to stay signed in.' : error.message;
    }
  };
  restore().then(() => {
    if (location.hash === '#signin' && !dialog.open) {
      history.replaceState(null,'',location.pathname + location.search);
      show();
    }
  });
})();
