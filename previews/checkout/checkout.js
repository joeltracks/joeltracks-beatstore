const byId = id => document.getElementById(id);
const stages = ['delivery', 'review', 'confirmation'];
const name = byId('buyer-name');
const email = byId('buyer-email');
const assent = byId('assent');
const payment = byId('pay');
const simulation = byId('simulation');
const status = byId('payment-status');
byId('review').append(status);

function stage(id) {
  const index = stages.indexOf(id);
  stages.forEach(key => { byId(key).hidden = key !== id; });
  document.querySelectorAll('.progress li').forEach((item, position) => {
    if (position === index) item.setAttribute('aria-current', 'step');
    else item.removeAttribute('aria-current');
  });
  byId('reset').hidden = index === 0;
  byId(id + '-title').focus();
}

function validate(input) {
  const missing = !input.value.trim();
  const message = input === name
    ? (missing ? 'Enter the name for your license.' : '')
    : (missing ? 'Enter your delivery email.' : input.validity.typeMismatch ? 'Use an email address like you@example.com.' : '');
  byId(input === name ? 'name-error' : 'email-error').textContent = message;
  if (message) input.setAttribute('aria-invalid', 'true');
  else input.removeAttribute('aria-invalid');
  return !message;
}

for (const input of [name, email]) {
  input.addEventListener('blur', () => { if (input.value) validate(input); });
  input.addEventListener('input', () => { if (input.hasAttribute('aria-invalid')) validate(input); });
}
byId('fill').addEventListener('click', () => {
  name.value = 'Sample Artist';
  email.value = 'artist@example.com';
  validate(name);
  validate(email);
});

byId('buyer').addEventListener('submit', event => {
  event.preventDefault();
  const validName = validate(name);
  const validEmail = validate(email);
  if (!validName || !validEmail) {
    (validName ? email : name).focus();
    return;
  }
  byId('review-name').textContent = name.value.trim();
  byId('review-email').textContent = email.value.trim();
  assent.checked = false;
  payment.disabled = true;
  status.hidden = true;
  stage('review');
});
byId('edit').addEventListener('click', () => stage('delivery'));
assent.addEventListener('change', () => { payment.disabled = !assent.checked; });
payment.addEventListener('click', () => {
  simulation.returnValue = 'cancel';
  simulation.showModal();
});
simulation.addEventListener('close', () => {
  switch (simulation.returnValue) {
    case 'success':
      byId('received-email').textContent = email.value.trim();
      stage('confirmation');
      break;
    case 'pending':
      status.textContent = 'Paystack is still confirming the payment. In checkout, wait for the result before trying again.';
      status.hidden = false;
      payment.firstChild.textContent = 'Check another preview result ';
      break;
    case 'failed':
      status.textContent = 'The sample payment failed. You can return to Paystack and try again.';
      status.hidden = false;
      payment.firstChild.textContent = 'Try again in preview ';
      break;
  }
});
function reset() {
  byId('buyer').reset();
  payment.firstChild.textContent = 'Continue to Paystack ';
  stage('delivery');
}
byId('reset').addEventListener('click', reset);
byId('done').addEventListener('click', reset);
