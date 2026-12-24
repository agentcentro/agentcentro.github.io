(() => {
  const dialog = document.querySelector('#account');
  const open = document.querySelector('#sign-in');
  const form = document.querySelector('#login');
  const id = document.querySelector('#member-id');
  const password = document.querySelector('#member-password');
  const status = document.querySelector('#account-status');
  const logout = document.querySelector('#logout');
  const draft = document.querySelector('#retry-email');
  const submit = form.querySelector('button');
  let receipt;
  let attempt = 0;

  function reset() {
    attempt++;
    receipt = null;
    draft.hidden = logout.hidden = true;
    draft.removeAttribute('href');
    form.hidden = false;
    submit.disabled = false;
    open.textContent = 'Sign In';
    status.textContent = '';
    form.reset();
  }

  async function refresh() {
    const current = receipt;
    const approved = await isApproved(current.id,current.username).catch(() => null);
    if (current !== receipt) return;
    const label = approved === null ? 'Status unavailable' : approved ? 'Approved' : 'Pending approval';
    status.textContent = '@' + current.username + ' / ' + current.id + ' / ' + label;
    if (approved && localStorage.getItem(pendingKey) === current.id) localStorage.removeItem(pendingKey);
    draft.hidden = approved || !!localStorage.getItem('prestige.sent.' + current.id);
    if (!draft.hidden) {
      draft.href = emailDraft(applicationMessage(current),current.id);
      status.textContent += '. Email delivery unconfirmed. Only resend if needed.';
    }
  }

  function show() {
    dialog.showModal();
    if (receipt) refresh();
    else id.focus();
  }
  open.addEventListener('click', show);
  dialog.querySelector('.menu-close').onclick = () => dialog.close();
  dialog.onclose = () => { if (!receipt) reset(); };
  logout.onclick = () => { reset(); dialog.close(); };
  window.addEventListener('pagehide',reset);
  form.onsubmit = async event => {
    event.preventDefault();
    if (submit.disabled) return;
    const active = ++attempt;
    submit.disabled = true;
    status.textContent = 'Unlocking receipt...';
    try {
      const result = await unlockReceipt(id.value.trim().toUpperCase(),password.value);
      if (active !== attempt) return;
      password.value = '';
      receipt = result;
      form.hidden = true;
      logout.hidden = false;
      open.textContent = 'Account';
      logout.focus();
      await refresh();
    } catch (error) {
      if (active !== attempt) return;
      password.value = '';
      submit.disabled = false;
      status.textContent = error.message;
    }
  };
  if (location.hash === '#signin') show();
})();
