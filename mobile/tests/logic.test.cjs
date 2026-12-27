// Mobile logic that can be checked without a phone: permissions, money maths,
// receipts and the offline queue's state rule. Run with: npm test
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

// Loads a TypeScript source file directly, replacing device-only modules with stand-ins.
function load(relativePath, stubs = {}) {
  const filename = path.resolve(__dirname, '..', relativePath);
  const { outputText } = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
    fileName: filename,
  });
  const mod = { exports: {} };
  new Function('require', 'module', 'exports', outputText)(name => {
    if (Object.hasOwn(stubs, name)) return stubs[name];
    if (name.startsWith('.')) return load(path.join(path.dirname(relativePath), name + '.ts'), stubs);
    throw new Error('Unexpected import in a logic test: ' + name);
  }, mod, mod.exports);
  return mod.exports;
}
const base = 'src/components/kassa-demo/';
const { canAccess } = load(base + 'access.ts');
const { naira, toKobo } = load(base + 'theme.ts');
const device = { 'react-native': { Platform: { OS: 'android' }, Linking: {} }, 'expo-print': {}, 'expo-sharing': {}, './receipt-qr': { receiptQrDataUrl: () => 'data:image/png;base64,QR' } };
const { receiptMethod, receiptText, receiptHtml } = load(base + 'receipt-tools.ts', device);
const { formattedDate, expenseReceiptPath, expenseError } = load(base + 'expenses-data.ts');

const scope = (myRole, myPermissions) => ({ businessId: 'b', branchId: 'r', myRole, myPermissions });
const sale = (extra = {}) => ({
  reference: 'KSA-1', createdAt: '2026-12-27T10:00:00.000Z', customer: null, subtotal: '1500.00', discount: '0.00', total: '1500.00',
  items: [{ name: 'Malt', quantity: 3, unitPrice: '500.00', lineTotal: '1500.00' }],
  payments: [{ channel: 'CASH', status: 'SUCCEEDED', provider: null }], ...extra,
});

test('permissions: owner sees everything, staff only what their role lists', () => {
  assert.equal(canAccess(null, 'Manage sales'), false);
  assert.equal(canAccess(scope('Owner', []), 'Refund sales'), true);
  assert.equal(canAccess(scope('Manager', ['*']), 'Manage business settings'), true);
  assert.equal(canAccess(scope('Cashier', ['Manage sales']), 'Manage sales'), true);
  assert.equal(canAccess(scope('Cashier', ['Manage sales']), 'Refund sales'), false);
  assert.equal(canAccess(scope('Cashier', ['Manage sales']), 'Apply discounts'), false);
  assert.equal(canAccess(scope('Cashier', undefined), 'Manage sales'), false);
});

test('permissions: the older combined sales permission still opens sales and transactions, nothing more', () => {
  const legacy = scope('Sales Lead', ['Manage sales & transactions']);
  assert.equal(canAccess(legacy, 'Manage sales'), true);
  assert.equal(canAccess(legacy, 'View transactions'), true);
  assert.equal(canAccess(legacy, 'Refund sales'), false);
  assert.equal(canAccess(legacy, 'Manage products & inventory'), false);
});

test('money: amounts are converted to whole kobo without floating-point drift', () => {
  assert.equal(toKobo(0.1 + 0.2), 30);
  assert.equal(toKobo(19.99), 1999);
  assert.equal(toKobo(1234.565), 123457);
  assert.equal(toKobo(0), 0);
  assert.equal(naira(1500), '₦1,500');
  assert.equal(naira(1500.5), '₦1,500.5');
  assert.equal(naira(1234567.89), '₦1,234,567.89');
});

test('receipt text: discount and cash lines appear only when they apply', () => {
  const plain = receiptText({ sale: sale(), cashReceived: null, change: 0 });
  assert.match(plain, /KASSA — SALE RECEIPT/);
  assert.match(plain, /Malt — 3 × ₦500 = ₦1,500/);
  assert.match(plain, /Total: ₦1,500/);
  assert.match(plain, /Payment: Cash/);
  assert.doesNotMatch(plain, /Discount/);
  assert.doesNotMatch(plain, /Cash received/);
  const full = receiptText({ sale: sale({ discount: '100.00', total: '1400.00', customer: 'Ngozi' }), cashReceived: 2000, change: 600 });
  assert.match(full, /Customer: Ngozi/);
  assert.match(full, /Discount: −₦100/);
  assert.match(full, /Total: ₦1,400/);
  assert.match(full, /Cash received: ₦2,000/);
  assert.match(full, /Change given: ₦600/);
});

test('receipt text: a test payment is never presented as real money', () => {
  const text = receiptText({ sale: sale({ payments: [{ channel: 'CARD', status: 'SUCCEEDED', provider: 'PAYSTACK_TEST' }] }), cashReceived: null, change: 0 });
  assert.match(text, /NON-LIVE RECEIPT/);
  assert.match(text, /No real funds received/);
  assert.doesNotMatch(text, /SALE RECEIPT\n/);
});

test('receipt HTML: product names cannot inject markup into a printed receipt', () => {
  const html = receiptHtml({ sale: sale({ items: [{ name: '<script>alert("x")</script> & Co', quantity: 1, unitPrice: '1500.00', lineTotal: '1500.00' }] }), cashReceived: null, change: 0 });
  assert.equal(html.includes('<script>'), false);
  assert.match(html, /&lt;script&gt;alert\(&quot;x&quot;\)&lt;\/script&gt; &amp; Co/);
});

test('payment method labels', () => {
  assert.equal(receiptMethod('CASH'), 'Cash');
  assert.equal(receiptMethod('BANK_TRANSFER'), 'Bank transfer');
  assert.equal(receiptMethod('POS'), 'POS terminal');
  assert.equal(receiptMethod('SOME_NEW_METHOD'), 'SOME NEW METHOD');
});

test('expenses: dates and receipt addresses', () => {
  assert.equal(formattedDate('not-a-date'), 'not-a-date');
  assert.match(formattedDate('2026-12-27'), /27/);
  assert.equal(expenseReceiptPath('biz/1', 'exp 2'), 'expenses/exp%202/receipt?businessId=biz%2F1');
  assert.equal(expenseError(new Error('Too large'), 'fallback'), 'Too large');
  assert.equal(expenseError('odd', 'fallback'), 'fallback');
});

test('offline queue: a sale held for the owner no longer counts as stuck on the phone', () => {
  const { stillOnDevice } = load(base + 'offline-cash.ts', { 'expo-sqlite': {}, 'expo-crypto': {} });
  assert.equal(stillOnDevice('QUEUED'), true);
  assert.equal(stillOnDevice('REVIEW'), true);
  assert.equal(stillOnDevice('HELD'), false);
  assert.equal(stillOnDevice('SYNCED'), false);
});

test('transaction filters become the server query, in Lagos calendar days', () => {
  const { salesPageQuery, lagosDay, SALES_PAGE_SIZE } = load(base + 'sales-query.ts');
  const scope = { businessId: 'biz 1', branchId: 'br/2' };
  // 23:30 UTC on 27 Dec is already 28 Dec in Lagos (UTC+1).
  const now = Date.UTC(2026, 11, 27, 23, 30);
  assert.equal(lagosDay(now), '2026-12-28');
  const all = salesPageQuery(scope, { period: 'All time', status: 'All statuses', channel: 'All payments', search: '  ' }, 1, now);
  assert.equal(all, 'businessId=biz%201&branchId=br%2F2&page=1&pageSize=' + SALES_PAGE_SIZE);
  const today = new URLSearchParams(salesPageQuery(scope, { period: 'Today', status: 'Failed', channel: 'Transfer', search: ' Ada & co ' }, 3, now));
  assert.deepEqual([today.get('from'), today.get('to'), today.get('status'), today.get('channel'), today.get('q'), today.get('page')],
    ['2026-12-28', '2026-12-28', 'FAILED', 'BANK_TRANSFER', 'Ada & co', '3']);
  const week = new URLSearchParams(salesPageQuery(scope, { period: 'Last 7 days', status: 'Successful', channel: 'Bank transfer', search: '' }, 1, now));
  assert.deepEqual([week.get('from'), week.get('to'), week.get('status'), week.get('channel'), week.has('q')],
    ['2026-12-22', '2026-12-28', 'SUCCESS', 'BANK_TRANSFER', false]);
  // An unknown filter value is left out instead of being sent as-is.
  assert.equal(new URLSearchParams(salesPageQuery(scope, { period: 'All time', status: 'Weird', channel: 'Barter', search: 'x'.repeat(200) }, 1, now)).get('q').length, 80);
});
