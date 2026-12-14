const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'js', 'app.js'), 'utf8')
  .replace(/^import .*;\r?\n/gm, '')
  .replaceAll('import.meta.url', '"https://test.invalid/app.js"');
const context = { document: { addEventListener() {} }, window: {}, console };
vm.runInNewContext(`${source}\nglobalThis.normalizeWhatsAppNumber = normalizeWhatsAppNumber; globalThis.getPropertyWhatsAppUrl = getPropertyWhatsAppUrl;`, context);
const normalize = context.normalizeWhatsAppNumber;

test('formats international numbers for WhatsApp links', () => {
  assert.equal(normalize('00971501234567'), '971501234567');
  assert.equal(normalize('+971 50 123 4567'), '971501234567');
  assert.equal(normalize('971501234567'), '971501234567');
});

test('rejects numbers that cannot be used in a WhatsApp link', () => {
  assert.equal(normalize('0501234567'), null);
  assert.equal(normalize('00'), null);
  assert.equal(normalize('+971 phone'), null);
  assert.equal(normalize('1234567890123456'), null);
  assert.equal(normalize(''), null);
});

test('opens the property message directly in WhatsApp Web on desktop and the app on mobile', () => {
  const number = '971501234567';
  const message = 'Hello, I am interested in "Home & Garden" (ref A/123).';
  for (const [agent, origin, pathname] of [
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 'https://web.whatsapp.com', '/send'],
    ['Mozilla/5.0 (Macintosh; Intel Mac OS X)', 'https://web.whatsapp.com', '/send'],
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)', 'https://wa.me', `/${number}`],
    ['Mozilla/5.0 (Linux; Android 14)', 'https://wa.me', `/${number}`]
  ]) {
    const url = new URL(context.getPropertyWhatsAppUrl(number, message, agent));
    assert.equal(url.origin, origin);
    assert.equal(url.pathname, pathname);
    assert.equal(url.searchParams.get('text'), message);
    if (origin === 'https://web.whatsapp.com') assert.equal(url.searchParams.get('phone'), number);
  }
});
