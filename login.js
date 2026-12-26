(() => {
  if (location.hash === '#signin') {
    location.replace('/account');
    return;
  }
  const link = document.querySelector('#sign-in');
  async function updateLabel() {
    const saved = await session('get').catch(() => null);
    link.textContent = (saved?.token ? saved.expires > Date.now() : saved?.key) ? 'Account' : 'Sign In';
  }
  if (typeof BroadcastChannel === 'function') {
    const updates = new BroadcastChannel('prestige.login');
    updates.onmessage = updateLabel;
  }
  window.addEventListener('pageshow', event => { if (event.persisted) updateLabel(); });
  updateLabel();
})();
