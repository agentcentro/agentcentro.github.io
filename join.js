const joinTitle = document.querySelector('#join-title');
const joinCheck = document.querySelector('#join-check');
const application = document.querySelector('#join-application');
const terms = document.querySelector('#join-terms');
const steps = document.querySelectorAll('.join-progress li');
const answer = document.querySelector('#check-answer');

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
  application.hidden = true;
  terms.hidden = false;
  steps[1].removeAttribute('aria-current');
  steps[2].setAttribute('aria-current', 'step');
  joinTitle.textContent = 'Terms of Service';
  joinTitle.focus();
});

terms.addEventListener('submit', event => {
  event.preventDefault();
  terms.hidden = true;
  steps[2].removeAttribute('aria-current');
  document.querySelector('#join-finished').hidden = false;
  joinTitle.textContent = 'Terms accepted';
  joinTitle.focus();
});
