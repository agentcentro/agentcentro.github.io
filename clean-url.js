// Keep old bookmarks working while showing the clean GitHub Pages URL.
if (location.pathname.endsWith('.html')) {
  const url = new URL(location.href);
  url.pathname = url.pathname === '/index.html' ? '/' : url.pathname.slice(0, -5);
  history.replaceState(history.state, '', url);
}
