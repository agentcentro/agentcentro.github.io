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

application.addEventListener('submit', event => {
  event.preventDefault();
  usernameError.hidden = true;
  application.hidden = true;
  descriptionForm.hidden = false;
  joinTitle.textContent = 'Why do you wanna join?';
  document.querySelector('#join-description').focus();
});

document.querySelector('#description-back').addEventListener('click', () => editUsername());

descriptionForm.addEventListener('submit', event => {
  event.preventDefault();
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

terms.addEventListener('submit', async event => {
  event.preventDefault();
  if (confirmTerms.disabled) return;
  confirmTerms.disabled = true;
  lookupStatus.textContent = 'Checking Roblox username…';
  const username = usernameInput.value.trim();
  try {
    const response = await fetch('https://users.roproxy.com/v1/usernames/users', {
      method: 'POST',
      // A string body uses text/plain so this public lookup needs no CORS preflight.
      body: JSON.stringify({usernames: [username], excludeBannedUsers: false}),
      signal: AbortSignal.timeout(12000)
    });
    if (!response.ok) throw new Error('Lookup unavailable');
    const {data} = await response.json();
    if (!Array.isArray(data)) throw new Error('Invalid lookup response');
    if (!data.length) {
      editUsername(`The Roblox user “${username}” doesn’t exist. Check the username and try again.`);
      return;
    }
    const [user] = data;
    if (!Number.isSafeInteger(user.id) || user.name.toLowerCase() !== username.toLowerCase()) {
      throw new Error('Unexpected profile');
    }
    document.querySelector('#profile-display').textContent = user.displayName || user.name;
    document.querySelector('#profile-name').textContent = '@' + user.name;
    document.querySelector('#profile-link').href = `https://www.roblox.com/users/${user.id}/profile`;
    avatar.hidden = true;
    avatar.removeAttribute('src');
    profile.dataset.id = String(user.id);
    terms.hidden = true;
    profile.hidden = false;
    steps[2].removeAttribute('aria-current');
    steps[3].setAttribute('aria-current', 'step');
    joinTitle.textContent = 'Is this you?';
    joinTitle.focus();
    loadHeadshot(user.id);
  } catch {
    lookupStatus.textContent = 'We couldn’t check Roblox right now. Select Confirm to try again.';
  } finally {
    confirmTerms.disabled = false;
  }
});

function generateApplicationId() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code;
  do {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    code = Array.from(bytes, byte => alphabet[byte % alphabet.length]).join('');
  } while (!/[A-Z]/.test(code) || !/[0-9]/.test(code));
  return code.match(/.{4}/g).join('-');
}

async function sendApplication(contents, applicationId) {
  const status = document.querySelector('#submission-status');
  const retry = document.querySelector('#submission-retry');
  retry.hidden = true;
  status.textContent = 'Submitting your application… Please keep this page open.';
  try {
    const response = await fetch('https://formsubmit.co/ajax/f3llencentroscape@gmail.com', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        _subject: `Prestige clan application · ${applicationId}`,
        message: contents
      }),
      signal: AbortSignal.timeout(20000)
    });
    const result = await response.json();
    if (!response.ok || (result.success !== true && result.success !== 'true')) {
      throw new Error('Submission was not accepted');
    }
    status.textContent = 'Application submitted.';
  } catch {
    status.textContent = 'We couldn’t confirm submission. Retry or download a copy to keep.';
    retry.hidden = false;
  }
}

document.querySelector('#profile-no').addEventListener('click', () => editUsername());
document.querySelector('#profile-yes').addEventListener('click', () => {
  if (profile.hidden) return;
  const applicationId = generateApplicationId();
  document.querySelector('#application-id').textContent = applicationId;
  const username = usernameInput.value.trim();
  const level = document.querySelector('#rivals-level').value;
  const description = document.querySelector('#join-description').value;
  const profileUrl = document.querySelector('#profile-link').href;
  const contents = `Prestige clan application\nPrestige ID: ${applicationId}\nRoblox username: ${username}\nRoblox profile: ${profileUrl}\nRoblox Rivals experience: ${level}\nDescription: ${description}\n`;
  document.querySelector('#download-application').href =
    'data:text/plain;charset=utf-8,' + encodeURIComponent(contents);
  profile.hidden = true;
  steps[3].removeAttribute('aria-current');
  document.querySelector('#join-finished').hidden = false;
  joinTitle.textContent = 'Profile confirmed';
  joinTitle.focus();
  document.querySelector('#submission-retry button').onclick = () => sendApplication(contents, applicationId);
  sendApplication(contents, applicationId);
});
