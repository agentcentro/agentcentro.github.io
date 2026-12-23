const source = document.querySelector('#ids');
const profiles = new Map();
const entries = new Set();
for (const line of source.textContent.split(/\r?\n/)) {
  const [codes, profile = ''] = source.hasAttribute('data-profiles') ? line.split('|') : [line];
  const idsOnLine = codes.trim().split(/\s+/).filter(Boolean);
  for (const id of idsOnLine) entries.add(id);
  const username = profile.trim().replace(/^@/, '');
  if (idsOnLine.length === 1 && username) profiles.set(idsOnLine[0], username);
}
const ids = [...entries];
const list = document.querySelector('ul');
const copyAll = document.querySelector('#copy-all');
const feedback = document.querySelector('[role="status"]');

async function copyIds(value, message) {
  try {
    await navigator.clipboard.writeText(value);
    feedback.textContent = message;
  } catch {
    const field = document.createElement('textarea');
    field.readOnly = true;
    field.value = value;
    field.setAttribute('aria-label', 'IDs to copy');
    feedback.replaceChildren('Copy the selected text manually. ', field);
    field.focus();
    field.select();
  }
}

if (ids.length) {
  copyAll.hidden = list.hidden = false;
  feedback.textContent = 'Use “Copy all IDs” to copy one ID per line.';
  copyAll.onclick = () => copyIds(ids.join('\n'), 'All IDs copied.');
}
const avatars = new Map();
for (const id of ids) {
  const row = document.createElement('li');
  const code = document.createElement('code');
  code.textContent = id;
  const button = document.createElement('button');
  button.className = 'button secondary';
  button.textContent = 'Copy';
  button.setAttribute('aria-label', 'Copy ' + id);
  button.onclick = () => copyIds(id, 'Copied ' + id + '.');
  if (profiles.has(id)) {
    const username = profiles.get(id);
    const link = document.createElement('a');
    link.href = `https://www.roblox.com/users/profile?username=${encodeURIComponent(username)}`;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    const avatar = document.createElement('img');
    avatar.alt = '';
    avatar.width = avatar.height = 44;
    avatar.src = 'assets/prestige-hat.png';
    avatar.onerror = () => {
      avatar.onerror = null;
      avatar.src = 'assets/prestige-hat.png';
    };
    const key = username.toLowerCase();
    if (!avatars.has(key)) avatars.set(key, []);
    avatars.get(key).push(avatar);
    link.append(avatar, '@' + username);
    link.setAttribute('aria-label', 'View @' + username + ' on Roblox in a new tab');
    row.append(link);
  }
  row.append(code, button);
  list.append(row);
}

async function loadAvatars(usernames) {
  try {
    const users = await fetch('https://users.roproxy.com/v1/usernames/users', {
      method: 'POST',
      body: JSON.stringify({usernames, excludeBannedUsers: false}),
      signal: AbortSignal.timeout(12000)
    });
    if (!users.ok) return;
    const names = new Map();
    for (const {id, name} of (await users.json()).data) {
      if (Number.isSafeInteger(id) && usernames.includes(name.toLowerCase())) {
        names.set(id, name.toLowerCase());
      }
    }
    if (!names.size) return;
    const query = new URLSearchParams({userIds: [...names.keys()].join(','), size: '150x150', format: 'Png'});
    const images = await fetch('https://thumbnails.roproxy.com/v1/users/avatar-headshot?' + query, {
      signal: AbortSignal.timeout(8000)
    });
    if (!images.ok) return;
    for (const {targetId, state, imageUrl} of (await images.json()).data) {
      if (state !== 'Completed' || !names.has(targetId)) continue;
      const url = new URL(imageUrl);
      if (url.protocol !== 'https:' || !url.hostname.endsWith('.rbxcdn.com')) continue;
      for (const avatar of avatars.get(names.get(targetId))) avatar.src = url.href;
    }
  } catch {
    // Keep the Prestige hat when Roblox is unavailable.
  }
}

const usernames = [...avatars.keys()];
for (let i = 0; i < usernames.length; i += 50) {
  loadAvatars(usernames.slice(i, i + 50));
}
