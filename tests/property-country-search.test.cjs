const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function loadApi(response, calls) {
  const query = {
    select() { return this; },
    in() { return this; },
    order() { return this; },
    eq(field, value) { calls.push([field, value]); return this; },
    then(resolve) { return Promise.resolve(response).then(resolve); }
  };
  const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'js', 'api.js'), 'utf8')
    .replace(/^import .*;\r?\n/gm, '')
    .replace('export const ApiService', 'const ApiService');
  const context = { supabase: { from: () => query }, console };
  vm.runInNewContext(`${source}\nglobalThis.ApiService = ApiService;`, context);
  return context.ApiService;
}

test('country searches use live data, distinguish empty results, and report errors', async () => {
  const calls = [];
  const emptyApi = loadApi({ data: [], error: null }, calls);
  const empty = await emptyApi.getProperties({ purpose: 'sale', country: 'FR', liveOnly: true });
  assert.equal(empty.length, 0);
  assert.deepEqual(calls, [['purpose', 'sale'], ['country_code', 'FR']]);
  assert.equal((await emptyApi.getProperties()).length, 2);

  const failedApi = loadApi({ data: null, error: new Error('Database unavailable') }, []);
  await assert.rejects(failedApi.getProperties({ country: 'FR', liveOnly: true }), /Database unavailable/);
  const invalidApi = loadApi({ data: null, error: null }, []);
  await assert.rejects(invalidApi.getProperties({ liveOnly: true }), /Invalid property search response/);
});

test('off-plan country search filters projects by the selected country', async () => {
  const calls = [];
  const api = loadApi({ data: [], error: null }, calls);
  await api.getOffPlanProjects({ country: 'TR' });
  assert.ok(calls.some(([field, value]) => field === 'country_code' && value === 'TR'));
  calls.length = 0;
  await api.getOffPlanProjects();
  assert.ok(!calls.some(([field]) => field === 'country_code'));
});

function createSearchApp(getProperties) {
  const grid = { innerHTML: '', isConnected: true };
  const status = { textContent: '' };
  const main = {
    innerHTML: '',
    classList: { remove() {} },
    querySelector(selector) { return selector === '.property-results-grid' ? grid : status; }
  };
  const document = {
    addEventListener() {},
    getElementById: () => main,
    querySelectorAll: () => [],
    body: { classList: { remove() {} } }
  };
  const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'js', 'app.js'), 'utf8')
    .replace(/^import .*;\r?\n/gm, '')
    .replaceAll('import.meta.url', '"https://test.invalid/app.js"');
  const context = {
    document, window: {}, console,
    store: { getState: () => ({ language: 'en', currency: 'AED' }) },
    ApiService: { getProperties }
  };
  vm.runInNewContext(`${source}\nglobalThis.App = AlMahaApp;`, context);
  const app = Object.create(context.App.prototype);
  let search;
  app.setupSearchControls = callback => { search = callback; };
  app.bindPropertyActions = () => {};
  return { app, main, grid, status, search: (...args) => search(...args) };
}

test('Iraq is searchable and its listing prices retain the Iraqi dinar', async () => {
  const property = { id: 'one', title: 'Home', price: 1000000, currency: 'IQD', image: '', location: 'Baghdad, Iraq' };
  const screen = createSearchApp(async () => [property]);
  await screen.app.renderPropertySearchPage();
  assert.match(screen.main.innerHTML, /<option value="IQ">Iraq<\/option>/);
  assert.ok(screen.app.getCities('IQ').includes('Baghdad'));
  assert.equal(screen.app.getCountryCurrency('IQ'), 'IQD');
  assert.match(screen.grid.innerHTML, /IQD/);
  assert.match(screen.grid.innerHTML, /1,000,000/);
  assert.doesNotMatch(screen.grid.innerHTML, /AED/);

  const api = loadApi({ data: [{ id: 'one', city: 'Baghdad', country_code: 'IQ', currency: 'IQD' }], error: null }, []);
  const results = await api.getProperties({ purpose: 'sale', country: 'IQ', liveOnly: true });
  assert.equal(results[0].location, 'Baghdad, Iraq');
  assert.equal(results[0].currency, 'IQD');
});

test('requested countries are selectable and Turkish listings retain their currency', async () => {
  const property = { id: 'one', title: 'Home', price: 1000000, currency: 'TRY', image: '', location: 'Istanbul, Turkey' };
  const screen = createSearchApp(async () => [property]);
  await screen.app.renderPropertySearchPage('rent');
  for (const [code, country] of [['KW', 'Kuwait'], ['OM', 'Oman'], ['SA', 'Saudi Arabia'], ['BH', 'Bahrain'], ['JO', 'Jordan'], ['EG', 'Egypt'], ['TN', 'Tunisia'], ['LB', 'Lebanon'], ['TR', 'Turkey']]) {
    assert.ok(screen.main.innerHTML.includes(`<option value="${code}">${country}</option>`));
    assert.ok(screen.app.getCities(code).length > 0);
  }
  assert.equal(screen.app.getCountryCurrency('TR'), 'TRY');
  assert.match(screen.grid.innerHTML, /TRY/);
  assert.match(screen.grid.innerHTML, /1,000,000/);
  assert.doesNotMatch(screen.grid.innerHTML, /AED/);
  const api = loadApi({ data: [{ id: 'one', city: 'Istanbul', country_code: 'TR', currency: 'TRY' }], error: null }, []);
  const results = await api.getProperties({ country: 'TR', liveOnly: true });
  assert.equal(results[0].location, 'Istanbul, Turkey');
});

test('search displays a country apology only for an empty successful result', async () => {
  const property = { id: 'one', title: 'Home', price: 1, image: '', location: 'Dubai' };
  const screen = createSearchApp(async ({ country }) => {
    if (country === 'FR') return [];
    if (country === 'DE') throw new Error('Database unavailable');
    return [property];
  });
  await screen.app.renderPropertySearchPage();
  assert.match(screen.grid.innerHTML, /Home/);
  await screen.search('FR', 'France');
  assert.equal(screen.status.textContent, 'Sorry, no properties for this search were found in France.');
  assert.equal(screen.grid.innerHTML, '');
  await screen.search('AE', 'United Arab Emirates');
  assert.match(screen.grid.innerHTML, /Home/);
  assert.equal(screen.status.textContent, '');
  await screen.search('DE', 'Germany');
  assert.equal(screen.status.textContent, 'Unable to load properties. Please try again.');
});

test('an older search cannot overwrite a more recent country search', async () => {
  let finishFrance;
  const screen = createSearchApp(({ country }) => {
    if (country === 'FR') return new Promise(resolve => { finishFrance = resolve; });
    return Promise.resolve([]);
  });
  await screen.app.renderPropertySearchPage();
  const france = screen.search('FR', 'France');
  await screen.search('DE', 'Germany');
  finishFrance([]);
  await france;
  assert.match(screen.status.textContent, /Germany/);
});
