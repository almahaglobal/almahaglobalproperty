const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function createApp(supabase = {}, setTimeout = () => {}) {
  const file = path.join(__dirname, '..', 'src', 'js', 'app.js');
  const source = fs.readFileSync(file, 'utf8')
    .replace(/^import .*;\r?\n/gm, '')
    .replaceAll('import.meta.url', '"https://test.invalid/app.js"');
  const context = {
    supabase,
    document: { addEventListener() {} },
    window: {},
    console,
    setTimeout
  };
  vm.runInNewContext(`${source}\nglobalThis.App = AlMahaApp;`, context, { filename: file });
  return Object.create(context.App.prototype);
}

test('only approved accounts with confirmed email can use messaging', () => {
  const app = createApp();
  assert.equal(app.canUseInquiryMessaging(null), false);
  assert.equal(app.canUseInquiryMessaging({ id: 'a', emailConfirmed: true, verificationStatus: 'pending_verification' }), false);
  assert.equal(app.canUseInquiryMessaging({ id: 'a', emailConfirmed: false, verificationStatus: 'approved' }), false);
  assert.equal(app.canUseInquiryMessaging({ id: 'a', emailConfirmed: true, verificationStatus: 'approved' }), true);
});

test('thread renders earlier replies and escaped messages for both participants', () => {
  const app = createApp();
  const inquiry = { id: 'thread', user_id: 'buyer', reply_body: 'Earlier', replied_at: '2026-01-01T00:00:00Z' };
  const messages = [{ sender_id: 'agent', body: '<script>bad</script>', created_at: '2026-01-02T00:00:00Z' }];
  const user = { id: 'buyer', emailConfirmed: true, verificationStatus: 'approved' };
  const html = app.renderInquiryConversation(inquiry, messages, user);
  assert.match(html, /Earlier/);
  assert.match(html, /Listing team/);
  assert.match(html, /&lt;script&gt;bad&lt;\/script&gt;/);
  assert.match(html, /data-inquiry-reply/);
  assert.doesNotMatch(html, /<script>bad/);
  assert.doesNotMatch(app.renderInquiryConversation({ id: 'old', user_id: null }, [], user), /mailto:|data-inquiry-reply/);
});

test('loads all message pages and reports query errors', async () => {
  const requested = [];
  const firstPage = Array.from({ length: 1000 }, (_, id) => ({ id, inquiry_id: 'thread' }));
  const client = {
    from() {
      return {
        select() { return this; },
        in() { return this; },
        order() { return this; },
        async range(start) {
          requested.push(start);
          return { data: start === 0 ? firstPage : [{ id: 1000, inquiry_id: 'thread' }], error: null };
        }
      };
    }
  };
  const app = createApp(client);
  const results = await app.loadInquiryMessages([{ id: 'thread', user_id: 'buyer' }]);
  assert.deepEqual(requested, [0, 1000]);
  assert.equal(results.get('thread').length, 1001);

  client.from = () => ({
    select() { return this; },
    in() { return this; },
    order() { return this; },
    async range() { return { data: null, error: new Error('inbox unavailable') }; }
  });
  await assert.rejects(app.loadInquiryMessages([{ id: 'thread', user_id: 'buyer' }]), /inbox unavailable/);
});

test('confirms a sent message, then returns home and closes its overlay', async () => {
  let scheduled;
  const app = createApp({}, (callback, delay) => {
    assert.equal(delay, 2500);
    scheduled = callback;
  });
  let homeVisits = 0;
  let overlayRemoved = false;
  app.renderHomepage = async () => { homeVisits++; };
  const status = { textContent: '', isConnected: true };
  const overlay = { remove() { overlayRemoved = true; } };
  app.showMessageConfirmation(status, 'Message sent.', overlay);
  assert.match(status.textContent, /Message sent.*Returning/);
  assert.equal(homeVisits, 0);
  await scheduled();
  assert.equal(homeVisits, 1);
  assert.equal(overlayRemoved, true);

  status.isConnected = false;
  await scheduled();
  assert.equal(homeVisits, 1);
});

test('website reply shows confirmation only after a successful insert', async () => {
  let handler;
  let insertError = null;
  const client = {
    from() {
      return { insert: async () => ({ error: insertError }) };
    }
  };
  const app = createApp(client);
  const status = { textContent: '' };
  const button = { disabled: false };
  const form = {
    elements: { replyBody: { value: 'Hello' } },
    dataset: { inquiryId: 'thread' },
    querySelector(selector) { return selector === 'button[type="submit"]' ? button : status; },
    addEventListener(_event, callback) { handler = callback; }
  };
  app.bindPropertyInquiryReplyForms({ querySelectorAll: () => [form] });

  insertError = new Error('Could not send');
  await handler({ preventDefault() {} });
  assert.equal(status.textContent, 'Could not send');
  assert.equal(button.disabled, false);

  insertError = null;
  await handler({ preventDefault() {} });
  assert.match(status.textContent, /Message sent.*Returning/);
  assert.equal(button.disabled, true);
});
