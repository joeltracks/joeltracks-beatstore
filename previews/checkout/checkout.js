const byId = id => document.getElementById(id);
const shop = ['cart', 'delivery', 'review', 'payment-stage', 'confirmation'];
const buyer = byId('buyer');
const nameField = byId('buyer-name');
const emailField = byId('buyer-email');
const assent = byId('assent');
const payment = byId('pay');
const simulation = byId('simulation');
const quoteButton = byId('quote-button');
const openPurchase = byId('open-purchase');
const recoverPurchase = byId('recover-purchase');
const mobile = matchMedia('(max-width: 710px)');
const cartKey = 'jt-preview:cart';
const paymentKey = 'jt-preview:payment';
const pollDelay = 10500;
let catalog;
let cart = {};
let quote;
let activeOrder;
let activePayment;
let deliveryToken;
let currentStage = 'cart';
let pollTimer;
let quoteBusy = false;
let quoteStale = false;
let checking = false;
let simulatedChoice;

function readSession(key) {
  try { return JSON.parse(sessionStorage.getItem(key)); }
  catch { return null; }
}
function writeSession(key, value) {
  try { sessionStorage.setItem(key, JSON.stringify(value)); }
  catch { /* Checkout also works without browser storage. */ }
}

function node(tag, content, className) {
  const element = document.createElement(tag);
  if (content !== undefined) element.textContent = content;
  if (className) element.className = className;
  return element;
}
async function request(path, body) {
  const response = await fetch(path, {
    method: body === undefined ? 'GET' : 'POST', cache: 'no-store',
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(15000)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(data.error || 'The local test is unavailable. Try again.'), { status: response.status });
  return data;
}
const money = (currency, amount) => new Intl.NumberFormat('en', {
  style: 'currency', currency, currencyDisplay: 'code'
}).format(amount / 100);
const formats = files => files.map(file => file === 'stems' ? 'Stems' : file.toUpperCase()).join(' + ');

function selections() {
  return catalog.beats.flatMap(beat => {
    const tier = catalog.tiers.find(item => item.tierId === cart[beat.id]);
    return tier ? [{ ...tier, beatId: beat.id, title: beat.title }] : [];
  });
}

function summary(snapshot) {
  const { currency, items, subtotalCents, discountCents, totalCents } = snapshot;
  const list = byId('summary-items');
  list.replaceChildren();
  for (const item of items) {
    const row = node('li', undefined, 'item');
    const description = node('div');
    description.append(node('strong', item.title), node('small', item.licenseName + ' · ' + formats(item.delivery)));
    row.append(description, node('span', money(currency, item.totalCents)));
    list.append(row);
  }
  const count = items.length + (items.length === 1 ? ' beat' : ' beats');
  byId('order-count').textContent = count;
  byId('summary-brief').textContent = items.length === 1 ? items[0].licenseName + ' · ' + items[0].title : 'Order summary · ' + count;
  byId('summary-compact-total').textContent = money(currency, totalCents);
  byId('summary-subtotal').textContent = money(currency, subtotalCents);
  byId('summary-discount').textContent = '−' + money(currency, discountCents);
  byId('discount-row').hidden = !discountCents;
  byId('summary-total').textContent = money(currency, totalCents);
}

function cartSummary() {
  const choices = selections();
  const totals = calculateBulkDeal(choices.map(item => item.priceCents / 100));
  summary({ ...totals, currency: catalog.currency, items: choices.map((item, index) => ({ ...item, ...totals.items[index] })) });
  byId('continue').disabled = !choices.length;
  quoteButton.disabled = !choices.length;
}

function buildCart() {
  for (const beat of catalog.beats) {
    const row = node('div', undefined, 'cart-row');
    const label = node('label', beat.title);
    const select = node('select');
    select.id = 'tier-' + beat.id;
    label.htmlFor = select.id;
    select.add(new Option('Leave out of cart', ''));
    for (const tier of catalog.tiers) {
      select.add(new Option(tier.licenseName + ' · ' + formats(tier.delivery), tier.tierId));
    }
    select.value = cart[beat.id] ?? '';
    select.addEventListener('change', () => {
      if (select.value) cart[beat.id] = select.value;
      else delete cart[beat.id];
      writeSession(cartKey, cart);
      cartSummary();
    });
    row.append(label, select);
    byId('cart-items').append(row);
  }
}
function stage(id, focus = true) {
  currentStage = id;
  for (const key of shop) byId(key).hidden = key !== id;
  const step = id === 'payment-stage' ? 2 : id === 'confirmation' ? 3 : shop.indexOf(id);
  document.querySelectorAll('.progress li').forEach((item, position) => {
    if (position === step) item.setAttribute('aria-current', 'step');
    else item.removeAttribute('aria-current');
  });
  for (const edit of document.querySelectorAll('[data-edit-cart]')) {
    edit.hidden = id !== 'delivery' && id !== 'review';
  }
  if (focus) byId(id + '-title').focus();
}

function renderAgreements() {
  const agreements = byId('agreements');
  agreements.replaceChildren();
  quote.items.forEach((item, index) => {
    const details = node('details', undefined, 'agreement');
    details.open = true;
    const summaryRow = node('summary');
    const title = node('span');
    title.append(node('strong', item.licenseName), node('small', item.title + ' · ' + formats(item.delivery)));
    summaryRow.append(title);

    const text = item.agreement;
    const highlights = text.split('\n').filter(line => /^(Scope:|Paid copies \/ downloads:|Publishing split|New Master revenue split)/.test(line));
    const overview = node('div', undefined, 'license-overview');
    overview.append(node('p', 'Files · ' + formats(item.delivery)), node('p', 'License fee · ' + money(quote.currency, item.totalCents)));
    if (highlights.length) {
      const list = node('ul');
      highlights.forEach(line => list.append(node('li', line)));
      overview.append(list);
    }

    const full = node('details', undefined, 'contract');
    full.append(node('summary', 'Read full agreement'));
    const article = node('div', undefined, 'terms');
    const navigation = node('ul', undefined, 'contract-links');
    const clauses = [...text.matchAll(/^\d+\.\s+.+$/gm)];
    let offset = 0;
    const addText = section => { if (section.trim()) article.append(node('p', section.trim(), 'agreement-text')); };
    clauses.forEach((clause, clauseIndex) => {
      addText(text.slice(offset, clause.index));
      const heading = node('h3', clause[0]);
      heading.id = 'license-' + index + '-section-' + clauseIndex;
      heading.tabIndex = -1;
      article.append(heading);
      const link = node('a', clause[0]);
      link.href = '#' + heading.id;
      link.addEventListener('click', event => { event.preventDefault(); heading.focus(); });
      const row = node('li');
      row.append(link);
      navigation.append(row);
      offset = clause.index + clause[0].length;
    });
    addText(text.slice(offset));
    if (clauses.length) full.append(navigation);
    full.append(article);
    details.append(summaryRow, overview, full);
    agreements.append(details);
  });
}

function validate(input) {
  const missing = !input.value.trim();
  const message = input === nameField
    ? (missing ? 'Enter the name for your license.' : '')
    : missing ? 'Enter your delivery email.'
      : input.validity.typeMismatch ? 'Enter an email address like artist@example.invalid.'
        : !/^[a-z0-9-]+@example\.invalid$/i.test(input.value.trim()) ? 'Use sample details for this local test.' : '';
  byId(input === nameField ? 'name-error' : 'email-error').textContent = message;
  if (message) input.setAttribute('aria-invalid', 'true');
  else input.removeAttribute('aria-invalid');
  return !message;
}
function quoteState() {
  if (currentStage !== 'review' || !quote) return;
  const remaining = quoteStale ? 0 : Math.max(0, Math.ceil((Date.parse(quote.expiresAt) - Date.now()) / 1000));
  const minutes = Math.floor(remaining / 60);
  const seconds = String(remaining % 60).padStart(2, '0');
  byId('quote-expiry').textContent = remaining ? 'Quote valid for ' + minutes + ':' + seconds : 'This quote needs to be refreshed.';
  byId('refresh-quote').hidden = remaining > 0;
  byId('refresh-quote').disabled = quoteBusy;
  assent.disabled = !remaining || quoteBusy;
  payment.disabled = !remaining || !assent.checked || quoteBusy;
}
function comparable(snapshot) {
  return JSON.stringify([snapshot.currency, snapshot.totalCents, snapshot.items.map(item =>
    [item.beatId, item.tierId, item.licenseVersion, item.delivery, item.totalCents, item.agreement])]);
}
function reviewNotice(message) {
  byId('review-status').hidden = !message;
  byId('review-status').textContent = message;
}
async function prepareQuote({ refresh = false } = {}) {
  if (quoteBusy) return;
  const validName = validate(nameField);
  const validEmail = validate(emailField);
  if (!validName || !validEmail) {
    stage('delivery', false);
    (validName ? emailField : nameField).focus();
    return;
  }
  quoteBusy = true;
  quoteButton.disabled = true;
  quoteState();
  byId('quote-status').textContent = 'Preparing your agreements…';
  if (refresh) reviewNotice('Refreshing your quote…');
  try {
    const previous = quote;
    const { quote: next } = await request('/api/quotes', {
      intentId: crypto.randomUUID(),
      buyer: { name: nameField.value.trim(), email: emailField.value.trim() },
      items: selections().map(({ beatId, tierId }) => ({ beatId, tierId }))
    });
    quote = next;
    quoteStale = false;
    byId('review-email').textContent = next.buyer.email;
    renderAgreements();
    summary(next);
    assent.checked = false;
    byId('pay-label').textContent = 'Continue to Paystack · ' + money(next.currency, next.totalCents);
    const changed = previous && comparable(previous) !== comparable(next);
    reviewNotice(refresh ? changed ? 'The quote changed. Review the updated price and agreements before accepting.'
      : 'Quote refreshed. Review and accept the agreement to continue.' : '');
    byId('quote-status').textContent = '';
    stage('review');
  } catch (error) {
    byId('quote-status').textContent = error.message;
    if (refresh) reviewNotice(error.message);
  } finally {
    quoteBusy = false;
    quoteButton.disabled = !selections().length;
    quoteState();
  }
}

function setPaymentStage(heading, message) {
  byId('payment-stage-title').textContent = heading;
  byId('payment-status').textContent = message;
  byId('pending-reference').textContent = activeOrder || '—';
  if (currentStage !== 'payment-stage') stage('payment-stage');
}
function storePayment() {
  writeSession(paymentKey, activeOrder ? { order: activeOrder, reference: activePayment } : null);
}
function scheduleCheck() {
  clearTimeout(pollTimer);
  pollTimer = setTimeout(() => checkPayment(), pollDelay);
}
function showConfirmation(outcome) {
  deliveryToken = outcome.deliveryToken ?? deliveryToken;
  byId('received-email').textContent = outcome.email || quote?.buyer.email || 'See the original checkout email';
  byId('order-reference').textContent = outcome.payment.orderReference;
  byId('email-status').textContent = outcome.emailStatus === 'captured'
    ? 'Confirmation email captured in the local test inbox.' : 'Payment verified. The confirmation email is being prepared.';
  if (currentStage !== 'confirmation') stage('confirmation');
  if (outcome.emailStatus !== 'captured') scheduleCheck();
}
async function checkPayment(result) {
  if (checking) return;
  clearTimeout(pollTimer);
  checking = true;
  byId('check-payment').hidden = true;
  byId('simulate-update').hidden = true;
  byId('retry-payment').hidden = true;
  if (currentStage !== 'confirmation') setPaymentStage('Checking your payment', 'Please wait while we confirm the status.');
  try {
    if (!activeOrder) {
      const { order } = await request('/api/quotes/' + quote.id + '/accept', { contentHash: quote.contentHash, accepted: true });
      activeOrder = order.reference;
      storePayment();
    }
    if (!activePayment) {
      const { payment: attempt } = await request('/api/payment-attempts', { orderReference: activeOrder });
      activePayment = attempt.reference;
      storePayment();
    }
    const outcome = await request('/preview/payment-result', { reference: activePayment, result });
    const state = outcome.payment.status;
    if (state === 'paid') {
      showConfirmation(outcome);
    } else if (state === 'failed' || state === 'abandoned') {
      setPaymentStage('Payment did not complete', 'Your cart and delivery details are ready for another try.');
      byId('retry-payment').hidden = false;
    } else {
      const review = state === 'review';
      setPaymentStage(review ? 'Payment needs review' : 'Waiting for Paystack', review
        ? 'We are checking the result for this order. Contact JT with your order reference if you need help.'
        : 'We’ll check again automatically. Keep this order open while Paystack confirms the payment.');
      byId('check-payment').hidden = false;
      byId('simulate-update').hidden = review;
      if (!review) scheduleCheck();
    }
  } catch (error) {
    if (error.status === 409 && !activePayment && quote) {
      // The local checkout refuses a stale reservation before initializing Paystack.
      activeOrder = undefined;
      storePayment();
      quoteStale = true;
      stage('review');
      reviewNotice('The quote changed or expired. Refresh it before continuing.');
      quoteState();
    } else if (activeOrder) {
      if (currentStage === 'confirmation') {
        byId('email-status').textContent = 'Payment verified. We’re still checking email delivery.';
      } else {
        setPaymentStage('Payment status unavailable', 'Check the same order again before making another payment.');
        byId('check-payment').hidden = false;
      }
      if (error.status !== 404) scheduleCheck();
    } else {
      stage('review');
      reviewNotice(error.message);
    }
  } finally {
    checking = false;
  }
}
function openSimulation() {
  simulation.returnValue = 'cancel';
  simulation.showModal();
}

for (const input of [nameField, emailField]) {
  input.addEventListener('blur', () => validate(input));
  input.addEventListener('input', () => { if (input.hasAttribute('aria-invalid')) validate(input); });
}
byId('fill').addEventListener('click', () => {
  nameField.value = 'Sample Artist';
  emailField.value = 'artist-' + crypto.randomUUID().slice(0, 8) + '@example.invalid';
  validate(nameField);
  validate(emailField);
});
buyer.addEventListener('submit', event => { event.preventDefault(); if (!quoteButton.disabled) prepareQuote(); });
byId('continue').addEventListener('click', () => stage('delivery'));
for (const edit of document.querySelectorAll('[data-edit-cart]')) {
  edit.addEventListener('click', () => { if (!quoteBusy) { quote = undefined; cartSummary(); stage('cart'); } });
}
byId('edit').addEventListener('click', () => { if (!quoteBusy) stage('delivery'); });
assent.addEventListener('change', quoteState);
byId('refresh-quote').addEventListener('click', () => prepareQuote({ refresh: true }));
payment.addEventListener('click', openSimulation);
byId('simulate-update').addEventListener('click', openSimulation);
byId('check-payment').addEventListener('click', () => checkPayment(simulatedChoice));
simulation.addEventListener('close', () => {
  if (simulation.returnValue === 'cancel') return;
  simulatedChoice = simulation.returnValue;
  checkPayment(simulatedChoice);
});
byId('retry-payment').addEventListener('click', () => {
  activeOrder = undefined;
  activePayment = undefined;
  deliveryToken = undefined;
  simulatedChoice = undefined;
  storePayment();
  stage('delivery', false);
  prepareQuote();
});

openPurchase.addEventListener('click', async () => {
  openPurchase.disabled = true;
  const notice = byId('purchase-status');
  notice.textContent = 'Opening your test purchase…';
  try {
    if (deliveryToken) {
      const token = deliveryToken;
      deliveryToken = undefined;
      try { await request('/api/access/exchange', { token }); }
      catch (error) { if (error.status !== 400) { deliveryToken = token; throw error; } }
    }
    const order = await request('/api/access/order');
    if (order.reference !== activeOrder) throw new Error('Request a fresh link to view this order.');
    const list = byId('purchase-files');
    list.replaceChildren();
    for (const item of [...order.files, ...order.agreements]) {
      const row = node('li');
      const link = node('a', item.name || 'View ' + item.license + ' · ' + item.title);
      link.href = item.url;
      row.append(link);
      list.append(row);
    }
    byId('purchase-delivery').hidden = false;
    notice.textContent = 'Your files and licenses are ready.';
  } catch (error) {
    notice.textContent = error.status === 401 ? 'Your link has expired or been used. Request a new link below.' : error.message;
  } finally {
    openPurchase.disabled = false;
  }
});
recoverPurchase.addEventListener('click', async () => {
  recoverPurchase.disabled = true;
  const notice = byId('purchase-status');
  notice.textContent = 'Preparing a new access link…';
  try {
    ({ deliveryToken } = await request('/preview/access-link', { reference: activePayment }));
    notice.textContent = 'A new link was captured in the test inbox. Select Access your purchase to use it.';
  } catch (error) {
    notice.textContent = error.message;
  } finally {
    recoverPurchase.disabled = false;
  }
});
byId('repeat-test').addEventListener('click', async () => {
  const button = byId('repeat-test');
  button.disabled = true;
  try {
    await request('/api/access/logout', {});
    clearTimeout(pollTimer);
    activeOrder = undefined;
    activePayment = undefined;
    deliveryToken = undefined;
    quote = undefined;
    simulatedChoice = undefined;
    byId('purchase-delivery').hidden = true;
    byId('purchase-status').textContent = '';
    storePayment();
    cartSummary();
    stage('cart');
  } catch (error) {
    byId('purchase-status').textContent = error.message;
  } finally {
    button.disabled = false;
  }
});

mobile.addEventListener('change', () => { byId('summary-details').open = !mobile.matches; });
byId('summary-details').open = !mobile.matches;
setInterval(quoteState, 1000);
request('/preview/catalog').then(result => {
  catalog = result;
  const previous = readSession(cartKey);
  cart = previous && typeof previous === 'object' ? previous : { [catalog.beats[0].id]: 'basic' };
  buildCart();
  cartSummary();
  const saved = readSession(paymentKey);
  if (saved?.order) {
    activeOrder = saved.order;
    activePayment = saved.reference;
    checkPayment();
  }
}).catch(error => { byId('cart-status').textContent = error.message; });
