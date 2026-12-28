// Workflow commits may precede a Pages build. Prefer the roster on main.
async function showClanRoster() {
  const urls = ['members.txt'];
  if (['prestigeclan.com', 'www.prestigeclan.com', 'agentcentro.github.io'].includes(location.hostname)) {
    urls.unshift('https://raw.githubusercontent.com/agentcentro/agentcentro.github.io/main/members.txt');
  }
  let current = false;
  for (const url of urls) {
    try {
      const response = await fetch(url, {cache: 'no-store', signal: AbortSignal.timeout(6000)});
      if (!response.ok) continue;
      const roster = (await response.text()).trim();
      if (roster && !roster.split(/\r?\n/).every(line =>
        /^(?:[A-Z0-9]{4}-){3}[A-Z0-9]{4} \| [a-zA-Z0-9_]{1,30}$/.test(line))) continue;
      document.querySelector('#ids').textContent = roster;
      current = url === urls[0];
      break;
    } catch {
      // The local copy or embedded roster can still be displayed.
      continue;
    }
  }
  const source = document.querySelector('#ids');
  const status = document.querySelector('[role="status"]');
  try {
    const decisions = await applicationDecisions();
    source.textContent = source.textContent.trim().split(/\r?\n/)
      .filter(line => !decisions.has(line.split(' | ')[0])).join('\n');
  } catch {
    source.textContent = '';
    status.textContent = 'Could not check the current roster. Reload to try again.';
    return;
  }
  if (!source.textContent) status.textContent = 'No members yet.';
  if (!current) {
    const notice = document.createElement('p');
    notice.textContent = 'Showing a saved roster. Recent approvals may be missing.';
    document.querySelector('#copy-all').before(notice);
  }
  const script = document.createElement('script');
  script.src = 'id-list.js';
  document.body.append(script);
}
showClanRoster();
