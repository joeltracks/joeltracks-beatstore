import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const script = readFileSync(new URL('../welcome-offer.js', import.meta.url), 'utf8');

function storefront(query = '', seen = false) {
  const location = new URL('https://example.test/' + query + '#store');
  const document = new EventTarget();
  const dialogs = [];
  const context = {
    URL, location, document, modal: { open: false }, privacyFormLink: '',
    route: () => location.hash.slice(1),
    history: { replaceState: (_, __, href) => { location.href = href; } },
    localStorage: { getItem: () => seen ? '1' : null, setItem: () => { seen = true; } },
    showDialog: (_, __, content) => { dialogs.push(content); }
  };
  runInNewContext(script, context);
  return { dialogs, location, render: available => runInNewContext(
    'welcomeOfferAvailable = ' + Boolean(available) + '; maybeShowWelcomeOffer()', context
  ) };
}

test('first visit shows the approved welcome offer once', () => {
  const page = storefront();
  page.render(true);
  page.render(true);
  assert.equal(page.dialogs.length, 1);
  assert.match(page.dialogs[0], /<strong>25% OFF<\/strong>/);
  assert.match(page.dialogs[0], /You can unsubscribe at any time/);
  assert.doesNotMatch(page.dialogs[0], /Continue browsing/i);
  const returning = storefront('', true);
  returning.render(true);
  assert.equal(returning.dialogs.length, 0);
});

test('explicit welcome link waits for availability and is consumed once', () => {
  const page = storefront('?welcome=1&ref=music', true);
  page.render(false);
  assert.equal(page.dialogs.length, 0);
  page.render(true);
  page.render(true);
  assert.equal(page.dialogs.length, 1);
  assert.equal(page.location.href, 'https://example.test/?ref=music#store');
});
