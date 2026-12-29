const joinTitle = document.querySelector('#join-title');
const joinCheck = document.querySelector('#join-check');
const application = document.querySelector('#join-application');
const descriptionForm = document.querySelector('#description-form');
const terms = document.querySelector('#join-terms');
const steps = document.querySelectorAll('.join-progress li');
const answer = document.querySelector('#check-answer');
const usernameInput = document.querySelector('#roblox-name');
const usernameError = document.querySelector('#username-error');
const lookupStatus = document.querySelector('#lookup-status');
const confirmTerms = terms.querySelector('button');
const profile = document.querySelector('#profile-review');
const avatar = document.querySelector('#profile-avatar');

const left = 1 + Math.floor(Math.random() * 9);
const right = 1 + Math.floor(Math.random() * 9);
const expectedSum = left + right;
document.querySelector('#check-question').textContent = `What is ${left} + ${right}?`;
answer.addEventListener('input', () => answer.setCustomValidity(''));
joinCheck.addEventListener('submit', event => {
  event.preventDefault();
  if (Number(answer.value) !== expectedSum) {
    answer.setCustomValidity('Check the sum and try again.');
    answer.reportValidity();
    return;
  }
  joinCheck.hidden = true;
  application.hidden = false;
  steps[0].removeAttribute('aria-current');
  steps[1].setAttribute('aria-current', 'step');
  joinTitle.textContent = 'Clan application';
  document.querySelector('#roblox-name').focus();
});

const level = document.querySelector('#rivals-level');
const levelList = document.querySelector('#level-list');
const levelError = document.querySelector('#level-error');
const options = [...levelList.children];
let activeIndex = 0;

function highlightLevel(index) {
  activeIndex = Math.max(0, Math.min(index, options.length - 1));
  options.forEach((option, i) => option.classList.toggle('active', i === activeIndex));
  const active = options[activeIndex];
  level.setAttribute('aria-activedescendant', active.id);
  active.scrollIntoView({block: 'nearest'});
}

function positionLevels() {
  if (levelList.hidden) return;
  const rect = level.getBoundingClientRect();
  const below = window.innerHeight - rect.bottom;
  const above = below < levelList.scrollHeight + 20 && rect.top > below;
  levelList.classList.toggle('above', above);
  levelList.style.maxHeight = Math.max(100, (above ? rect.top : below) - 20) + 'px';
}

function openLevels(index = options.findIndex(option => option.textContent === level.value)) {
  level.focus();
  levelList.hidden = false;
  level.setAttribute('aria-expanded', 'true');
  positionLevels();
  highlightLevel(index);
}

function closeLevels() {
  levelList.hidden = true;
  level.setAttribute('aria-expanded', 'false');
  level.removeAttribute('aria-activedescendant');
}

function chooseLevel(index) {
  options.forEach((option, i) => option.setAttribute('aria-selected', i === index));
  level.value = options[index].textContent;
  document.querySelector('#level-value').textContent = level.value;
  level.style.setProperty('--rank', index + 1);
  level.removeAttribute('aria-invalid');
  levelError.hidden = true;
  closeLevels();
  level.focus();
}

options.forEach((option, index) => {
  option.id = 'level-' + index;
  option.style.setProperty('--rank', index + 1);
  option.addEventListener('pointermove', () => {
    if (index !== activeIndex) highlightLevel(index);
  });
  option.addEventListener('click', () => chooseLevel(index));
});
levelList.addEventListener('mousedown', event => event.preventDefault());
level.addEventListener('click', () => levelList.hidden ? openLevels() : closeLevels());
level.addEventListener('blur', closeLevels);
document.addEventListener('pointerdown', event => {
  if (!levelList.hidden && !level.parentElement.contains(event.target)) closeLevels();
});
window.addEventListener('resize', positionLevels);
level.addEventListener('keydown', event => {
  const {key} = event;
  if (key === 'Escape' && !levelList.hidden) closeLevels();
  else if (key === 'Enter' || key === ' ') {
    if (levelList.hidden) openLevels();
    else chooseLevel(activeIndex);
  } else if (key === 'ArrowDown' || key === 'ArrowUp') {
    if (levelList.hidden) openLevels();
    else highlightLevel(activeIndex + (key === 'ArrowDown' ? 1 : -1));
  } else if (key === 'Home' || key === 'End') {
    openLevels(key === 'Home' ? 0 : options.length - 1);
  } else if (/^[a-z]$/i.test(key) && !event.ctrlKey && !event.metaKey && !event.altKey) {
    const index = options.findIndex(option => option.textContent.toLowerCase().startsWith(key.toLowerCase()));
    if (index < 0) return;
    openLevels(index);
  } else return;
  event.preventDefault();
});

application.addEventListener('submit', event => {
  event.preventDefault();
  usernameInput.value = usernameInput.value.trim().replace(/^@/,'');
  if (!/^[a-zA-Z0-9_]{1,30}$/.test(usernameInput.value)) {
    editUsername('Enter your Roblox username, not your display name or a profile link.');
    return;
  }
  if (!level.value) {
    levelError.hidden = false;
    level.setAttribute('aria-invalid', 'true');
    level.focus();
    return;
  }
  usernameError.hidden = true;
  application.hidden = true;
  descriptionForm.hidden = false;
  joinTitle.textContent = 'Why do you wanna join?';
  document.querySelector('#join-description').focus();
});

document.querySelector('#description-back').addEventListener('click', () => editUsername());

descriptionForm.addEventListener('submit', event => {
  event.preventDefault();
  const description = document.querySelector('#join-description');
  if (!description.value.trim()) { description.value = ''; description.reportValidity(); return; }
  descriptionForm.hidden = true;
  lookupStatus.textContent = '';
  terms.hidden = false;
  steps[1].removeAttribute('aria-current');
  steps[2].setAttribute('aria-current', 'step');
  joinTitle.textContent = 'Terms of Service';
  joinTitle.focus();
});

function editUsername(message = '') {
  descriptionForm.hidden = true;
  terms.hidden = true;
  profile.hidden = true;
  application.hidden = false;
  steps[2].removeAttribute('aria-current');
  steps[3].removeAttribute('aria-current');
  steps[1].setAttribute('aria-current', 'step');
  joinTitle.textContent = 'Clan application';
  usernameError.hidden = !message;
  usernameError.textContent = message;
  usernameInput.focus();
  usernameInput.select();
}

async function loadHeadshot(id) {
  const url = new URL('https://thumbnails.roproxy.com/v1/users/avatar-headshot');
  url.search = new URLSearchParams({userIds: id, size: '150x150', format: 'Png'});
  try {
    const response = await fetch(url, {signal: AbortSignal.timeout(8000)});
    if (!response.ok) return;
    const [headshot] = (await response.json()).data;
    if (profile.hidden || profile.dataset.id !== String(id) || headshot?.state !== 'Completed') return;
    const image = new URL(headshot.imageUrl);
    if (image.protocol === 'https:' && image.hostname.endsWith('.rbxcdn.com')) {
      avatar.src = image.href;
      avatar.hidden = false;
    }
  } catch {
    // The profile link and username remain available when a thumbnail is unavailable.
  }
}

avatar.addEventListener('error', () => { avatar.hidden = true; });

async function lookupRoblox(username) {
  let limited = false;
  for (const backup of [false,true]) {
    if (backup) lookupStatus.textContent = 'Trying the backup Roblox lookup…';
    try {
      const response = await fetch(backup ? 'https://users.roproxy.com/v1/usernames/users' : accountApi+'/roblox', {
        method:'POST',credentials:'omit',referrerPolicy:'no-referrer',
        headers:backup ? {} : {'Content-Type':'application/json'},
        body:JSON.stringify(backup ? {usernames:[username],excludeBannedUsers:false} : {username}),
        signal:AbortSignal.timeout(backup ? 5500 : 6500)
      });
      if (response.status===429) limited = true;
      if (!response.ok) continue;
      const {data} = await response.json();
      if (!Array.isArray(data)) continue;
      if (!data.length) return null;
      const [user] = data;
      if (Number.isSafeInteger(user?.id) && user.id>0 &&
          user.name?.toLowerCase()===username.toLowerCase()) return user;
    } catch { /* A network error or invalid response can still use the backup. */ }
  }
  throw Error(limited ? 'Too many profile checks. Wait a minute, then select Confirm again.'
    : 'Both profile checks failed. Your answers are still here. Check your connection and select Confirm again.');
}

terms.addEventListener('submit', async event => {
  event.preventDefault();
  if (confirmTerms.disabled) return;
  confirmTerms.disabled = true;
  lookupStatus.textContent = 'Checking Roblox username…';
  const username = usernameInput.value.trim();
  let user;
  try {
    user = await lookupRoblox(username);
  } catch (error) {
    lookupStatus.textContent = error.message;
    return;
  } finally {
    confirmTerms.disabled = false;
  }
  lookupStatus.textContent = '';
  if (!user) {
    editUsername(`No Roblox profile found for “${username}”. Check your username, not your display name.`);
    return;
  }
  document.querySelector('#profile-display').textContent = user.displayName || user.name;
  document.querySelector('#profile-name').textContent = '@' + user.name;
  document.querySelector('#profile-link').href = `https://www.roblox.com/users/${user.id}/profile`;
  avatar.hidden = true;
  profile.dataset.username = user.name;
  avatar.removeAttribute('src');
  profile.dataset.id = String(user.id);
  terms.hidden = true;
  profile.hidden = false;
  steps[2].removeAttribute('aria-current');
  steps[3].setAttribute('aria-current', 'step');
  joinTitle.textContent = 'Is this you?';
  joinTitle.focus();
  loadHeadshot(user.id);
});

// Public form access key for f3llencentroscape@gmail.com.
const web3FormsKey = '0ddd3ab8-30e5-4cd4-b126-4898e81bc8bc';
if (web3FormsKey) {
  document.querySelector('#submission-notice').textContent =
    'Web3Forms emails your application to Prestige for review. If approved, your Roblox username and clan ID will appear publicly on Clan IDs.';
} else {
  document.querySelector('#profile-yes').textContent = 'Yes, prepare email';
}

async function sendApplication(contents, applicationId) {
  const status = document.querySelector('#submission-status');
  const retry = document.querySelector('#submission-retry');
  const subject = `Prestige clan application · ${applicationId}`;
  document.querySelector('#email-application').href = emailDraft(contents,applicationId);
  if (!web3FormsKey) {
    status.textContent = 'Your application is ready. Open the email draft and press Send to submit it.';
    retry.hidden = false;
    retry.querySelector('button').hidden = true;
    return;
  }
  retry.hidden = true;
  status.textContent = 'Submitting your application… Please keep this page open.';
  const slow = setTimeout(() => {
    status.textContent = 'Still waiting for Web3Forms. Keep this page open to avoid submitting twice.';
  }, 5000);
  try {
    const response = await fetch('https://api.web3forms.com/submit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        access_key: web3FormsKey,
        subject,
        from_name: 'Prestige Clan',
        message: contents
      }),
      signal: AbortSignal.timeout(30000)
    });
    const result = await response.json().catch(() => null);
    if (response.ok && (result?.success === true || result?.success === 'true')) {
      localStorage.setItem('prestige.sent.' + applicationId,'yes');
      status.textContent = 'Application received. Your signup is pending approval.';
      return;
    }
    const message = result?.message;
    if (typeof message === 'string' && message.trim()) {
      status.textContent = 'Web3Forms reported “' + message.slice(0, 300) + '”';
    } else {
      status.textContent = `Web3Forms did not confirm submission (HTTP ${response.status}). Delivery is uncertain.`;
    }
    retry.hidden = false;
  } catch (error) {
    status.textContent = error.name === 'TimeoutError'
      ? 'Web3Forms took too long to respond. Your application may have arrived. Retrying could send a duplicate.'
      : 'Connection to Web3Forms failed. Check your internet connection or email your application directly.';
    retry.hidden = false;
  } finally {
    clearTimeout(slow);
  }
}

document.querySelector('#profile-no').addEventListener('click', () => editUsername());

const checking = document.querySelector('#checking');
const submitProfile = document.querySelector('#profile-yes');
const accountLink = document.querySelector('#join-finished a[href="/account"]');
const passwordLink = document.querySelector('#setup-password');

function showPending(id) {
  document.querySelectorAll('.join-panel form, .join-progress').forEach(el => el.hidden = true);
  checking.hidden = true;
  document.querySelector('#application-id').textContent = id;
  document.querySelector('#join-finished').hidden = false;
  joinTitle.textContent = 'Pending approval';
  document.querySelector('#submission-status').textContent =
    'Check your status on your account page.';
  joinTitle.focus();
}

async function checkPending() {
  try {
    const result = await pendingReceipt();
    if (result.pending) {
      showPending(result.id);
      if (result.banned) {
        joinTitle.textContent = 'BANNED!';
        document.querySelector('#join-finished p').textContent = 'This application has been banned.';
        document.querySelector('#submission-status').textContent = 'You cannot submit another application from this browser.';
        return;
      }
      const current = await savedAccount({verify:true}).catch(()=>null);
      if (current?.token && current.id === result.id) {
        accountLink.textContent = '@' + current.username;
        passwordLink.hidden = current.hasPassword !== false;
      }
      if (result.offline) joinTitle.textContent = 'Approval status unavailable';
      if (!localStorage.getItem('prestige.sent.' + result.id)) {
        document.querySelector('#submission-status').textContent = 'Email delivery was not confirmed. Open your account on this browser to retry.';
      }
      return;
    }
    checking.hidden = true;
    joinCheck.hidden = false;
  } catch (error) {
    checking.textContent = error.message + ' Reload to try again.';
    const home = document.createElement('a');
    home.href = '/';
    home.textContent = ' Back to Prestige';
    checking.append(home);
  }
}
checkPending();
watchPending(() => !document.querySelector('#join-finished').hidden &&
  document.querySelector('#pin-panel').hidden &&
  !submitProfile.disabled && joinTitle.textContent !== 'BANNED!', async () => {
  const result = await pendingReceipt();
  if (!result.pending || result.banned || result.id !== document.querySelector('#application-id').textContent) {
    location.reload();
  } else if (!result.offline && joinTitle.textContent === 'Approval status unavailable') {
    joinTitle.textContent = 'Pending approval';
  }
});
window.addEventListener('pageshow', event => { if (event.persisted) location.reload(); });

profile.addEventListener('submit', async event => {
  event.preventDefault();
  if (profile.hidden || submitProfile.disabled) return;
  const warning = document.querySelector('#register-error');
  const username = profile.dataset.username;
  const description = document.querySelector('#join-description').value;
  const profileUrl = document.querySelector('#profile-link').href;
  const back = document.querySelector('#profile-no');
  submitProfile.disabled = back.disabled = true;
  warning.textContent = 'Saving your application…';
  try {
    const result = await joinWithPin({username,profile:profileUrl,experience:level.value,description});
    showPending(result.id);
    if (!result.created) return;
    document.querySelector('#application-pin').textContent = result.pin;
    document.querySelector('#pin-panel').hidden = false;
    document.querySelector('#signin-status').textContent = result.signedIn
      ? 'Signed in as @' + username + '.'
      : 'Automatic sign-in failed. Allow browser storage and sign in with your ID and PIN.';
    if (result.signedIn) {
      accountLink.textContent = '@' + username;
      passwordLink.hidden = false;
    }
    const applicationId = result.id;
    const contents = applicationMessage({id:applicationId,username,profile:profileUrl,experience:level.value,description});
    document.querySelector('#submission-retry button').onclick = () => sendApplication(contents, applicationId);
    await sendApplication(contents, applicationId);
  } catch (error) {
    warning.textContent = error instanceof DOMException
      ? 'Could not save your receipt. Enable browser storage and use a secure connection.' : error.message;
  } finally {
    submitProfile.disabled = back.disabled = false;
  }
});
