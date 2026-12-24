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
  const updates = typeof BroadcastChannel === 'function' ? new BroadcastChannel('prestige.login') : null;

  // IndexedDB can store a non-exportable CryptoKey without serializing the password.
  function session(action, user) {
    return new Promise((resolve,reject) => {
      const request = indexedDB.open('prestige.sessions',1);
      request.onupgradeneeded = () => request.result.createObjectStore('login');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        try {
          const tx = db.transaction('login',action === 'get' ? 'readonly' : 'readwrite');
          const store = tx.objectStore('login');
          const op = action === 'put'
            ? store.put({id:user.id,key:user.sessionKey},'current')
            : store[action]('current');
          tx.oncomplete = () => resolve(op.result);
          tx.onabort = () => reject(tx.error);
        } catch (error) {
          reject(error);
        } finally {
          db.close();
        }
      };
    });
  }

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
  logout.onclick = async () => {
    try {
      await session('delete');
      reset();
      updates?.postMessage('changed');
      dialog.close();
    } catch {
      status.textContent = 'Sign-out failed. Allow site storage and try again.';
    }
  };

  async function restore() {
    const active = ++attempt;
    try {
      const saved = await session('get');
      const result = saved?.key && await unlockReceipt(saved.id,null,saved.key);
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
    logout.hidden = false;
    open.textContent = 'Account';
    if (dialog.open) {
      logout.focus();
      refresh();
    }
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
  restore().then(() => { if (location.hash === '#signin' && !dialog.open) show(); });
})();
