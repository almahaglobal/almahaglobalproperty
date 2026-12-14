const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'js', 'app.js'), 'utf8')
  .replace(/^import .*;\r?\n/gm, '')
  .replaceAll('import.meta.url', '"https://test.invalid/app.js"');
const context = { document: { addEventListener() {} }, window: {}, console };
vm.runInNewContext(`${source}\nglobalThis.normalizeWhatsAppNumber = normalizeWhatsAppNumber;`, context);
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
