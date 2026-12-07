const byId = id => document.getElementById(id);
const stages = ['delivery', 'review', 'confirmation'];
const name = byId('buyer-name');
const email = byId('buyer-email');
const assent = byId('assent');
const payment = byId('pay');
const simulation = byId('simulation');
const status = byId('payment-status');
const tier = byId('tier');
const quoteButton = byId('quote-button');
const quoteStatus = byId('quote-status');
const openPurchase = byId('open-purchase');
const view = byId('purchase-delivery');
let catalog;
let quote;
let attempt;
let deliveryToken;
let checkingPayment = false;
byId('review').append(status);

async function request(path, body) {
  const response = await fetch(path, {
    method: body === undefined ? 'GET' : 'POST', cache: 'no-store',
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'The local test is unavailable. Try again.');
  return data;
}

const money = (currency, amount) => new Intl.NumberFormat('en', {
  style: 'currency', currency, currencyDisplay: 'code'
}).format(amount / 100);
const formats = files => files.map(file => file === 'stems' ? 'Stems' : file.toUpperCase()).join(' + ');

function showSummary(item, currency, total) {
  byId('summary-license').textContent = item.licenseName + ' · ' + formats(item.delivery);
  byId('summary-price').textContent = money(currency, total);
  byId('summary-subtotal').textContent = money(currency, item.priceCents);
  byId('summary-total').textContent = money(currency, total);
}

function showSelection() {
  const selected = catalog.tiers.find(item => item.tierId === tier.value);
  if (selected) showSummary(selected, catalog.currency, selected.priceCents);
}

function renderAgreements() {
  const agreements = byId('agreements');
  agreements.replaceChildren();
  for (const item of quote.items) {
    const details = document.createElement('details');
    details.open = true;
    const summary = document.createElement('summary');
    const stack = document.createElement('span');
    const title = document.createElement('strong');
    const beat = document.createElement('small');
    title.textContent = item.licenseName;
    beat.textContent = item.title + ' · ' + formats(item.delivery);
    stack.append(title, beat);
    summary.append(stack);
    const documentBody = document.createElement('div');
    documentBody.className = 'terms';
    const transaction = document.createElement('p');
    transaction.className = 'agreement-meta';
    transaction.textContent = 'Buyer ' + quote.buyer.name + ' · License fee ' + money(quote.currency, item.totalCents);
    const fullText = document.createElement('p');
    fullText.className = 'agreement-text';
    fullText.textContent = item.agreement;
    documentBody.append(transaction, fullText);
    details.append(summary, documentBody);
    agreements.append(details);
  }
}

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
  email.value = 'artist-' + crypto.randomUUID().slice(0, 8) + '@example.invalid';
  validate(name);
  validate(email);
});

byId('buyer').addEventListener('submit', async event => {
  event.preventDefault();
  if (quoteButton.disabled) return;
  const validName = validate(name);
  const validEmail = validate(email);
  if (!validName || !validEmail) {
    (validName ? email : name).focus();
    return;
  }
  quoteButton.disabled = true;
  tier.disabled = true;
  quoteStatus.textContent = 'Preparing your agreement…';
  try {
    ({ quote } = await request('/api/quotes', {
      intentId: crypto.randomUUID(),
      buyer: { name: name.value.trim(), email: email.value.trim() },
      items: [{ beatId: catalog.beatId, tierId: tier.value }]
    }));
    attempt = undefined;
    byId('review-email').textContent = quote.buyer.email;
    renderAgreements();
    showSummary(quote.items[0], quote.currency, quote.totalCents);
    assent.checked = false;
    payment.disabled = true;
    payment.firstChild.textContent = 'Continue to Paystack ';
    status.hidden = true;
    byId('edit').disabled = false;
    quoteStatus.textContent = '';
    stage('review');
  } catch (error) {
    quoteStatus.textContent = error.message;
  } finally {
    quoteButton.disabled = false;
    tier.disabled = false;
  }
});
byId('edit').addEventListener('click', () => stage('delivery'));
assent.addEventListener('change', () => { payment.disabled = checkingPayment || !assent.checked; });
payment.addEventListener('click', () => {
  simulation.returnValue = 'cancel';
  simulation.showModal();
});
simulation.addEventListener('close', async () => {
  const result = simulation.returnValue;
  if (result === 'cancel') return;
  checkingPayment = true;
  assent.disabled = true;
  byId('reset').disabled = true;
  payment.disabled = true;
  byId('edit').disabled = true;
  status.hidden = false;
  status.textContent = 'Checking the test payment…';
  try {
    if (!attempt) {
      const { order } = await request('/api/quotes/' + quote.id + '/accept', {
        accepted: true, contentHash: quote.contentHash
      });
      ({ payment: attempt } = await request('/api/payment-attempts', { orderReference: order.reference }));
    }
    const outcome = await request('/preview/payment-result', { reference: attempt.reference, result });
    if (outcome.payment.status === 'paid') {
      deliveryToken = outcome.deliveryToken;
      byId('received-email').textContent = quote.buyer.email;
      byId('order-reference').textContent = outcome.payment.orderReference;
      byId('purchase-status').textContent = '';
      openPurchase.hidden = false;
      view.hidden = true;
      stage('confirmation');
      return;
    }
    if (outcome.payment.status === 'failed') {
      status.textContent = 'The simulated payment failed. Restart the test to try another purchase.';
      assent.disabled = true;
      return;
    }
    if (outcome.payment.status === 'pending') {
      status.textContent = 'The test payment is pending. You can check its status again after 10 seconds.';
      payment.firstChild.textContent = 'Check test payment ';
      payment.disabled = false;
    } else {
      status.textContent = 'The test payment needs review. The files and license are still locked.';
    }
  } catch (error) {
    status.textContent = error.message;
    assent.disabled = false;
    payment.disabled = !assent.checked;
    byId('edit').disabled = Boolean(attempt);
  } finally {
    checkingPayment = false;
    byId('reset').disabled = false;
  }
});

openPurchase.addEventListener('click', async () => {
  openPurchase.disabled = true;
  const notice = byId('purchase-status');
  notice.textContent = 'Opening your test purchase…';
  try {
    if (deliveryToken) {
      await request('/api/access/exchange', { token: deliveryToken });
      deliveryToken = undefined;
    }
    const order = await request('/api/access/order');
    const list = byId('purchase-files');
    list.replaceChildren();
    for (const item of [...order.files, ...order.agreements]) {
      const row = document.createElement('li');
      const link = document.createElement('a');
      link.href = item.url;
      link.textContent = item.name || 'View ' + item.license + ' · ' + item.title;
      row.append(link);
      list.append(row);
    }
    view.hidden = false;
    openPurchase.hidden = true;
    notice.textContent = 'Your test files and license are ready.';
  } catch (error) {
    notice.textContent = error.message;
  } finally {
    openPurchase.disabled = false;
  }
});

function reset() {
  byId('buyer').reset();
  assent.disabled = false;
  quote = undefined;
  attempt = undefined;
  deliveryToken = undefined;
  payment.firstChild.textContent = 'Continue to Paystack ';
  showSelection();
  stage('delivery');
}
byId('reset').addEventListener('click', reset);
tier.addEventListener('change', showSelection);

request('/preview/catalog').then(result => {
  catalog = result;
  for (const item of catalog.tiers) {
    tier.add(new Option(item.licenseName + ' · ' + money(catalog.currency, item.priceCents), item.tierId));
  }
  showSelection();
  tier.disabled = false;
  quoteButton.disabled = false;
}).catch(error => { quoteStatus.textContent = error.message; });
