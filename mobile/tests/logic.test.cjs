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

test('continuous scanning: a barcode left in view counts once, a deliberate re-scan counts again', () => {
  const { createScanGate, scanKey, findScanned, SAME_CODE_GAP_MS } = load(base + 'scan-rules.ts');
  const gate = createScanGate();
  let now = 1_000_000;
  assert.equal(gate.accept('6001234567890', now), true);
  // The camera keeps reporting it several times a second while it stays in view.
  for (let i = 0; i < 40; i++) { now += 250; assert.equal(gate.accept('6001234567890', now), false); }
  // Taken away for longer than the gap, then shown again: a second unit.
  now += SAME_CODE_GAP_MS + 1;
  assert.equal(gate.accept('6001234567890', now), true);
  // A different item straight after is accepted at once.
  assert.equal(gate.accept('5449000000996', now + 50), true);
  // Two barcodes in view together are each counted once, not alternately forever.
  const pair = createScanGate();
  const seen = [];
  for (let i = 0; i < 20; i++) seen.push(pair.accept(i % 2 ? 'B' : 'A', 5000 + i * 100));
  assert.equal(seen.filter(Boolean).length, 2);
  // UPC-A read as EAN-13 with a leading zero is the same barcode.
  assert.equal(scanKey(' 0123456789012 '), scanKey('123456789012'));
  const upc = createScanGate();
  assert.equal(upc.accept('123456789012', 0), true);
  assert.equal(upc.accept('0123456789012', 200), false);
  // After the catalogue is refreshed for a code, its next sighting goes through.
  upc.forget('123456789012');
  assert.equal(upc.accept('0123456789012', 400), true);
  assert.equal(gate.accept('   ', now), false);

  const catalog = [
    { id: 'a', sku: 'HEINZ', barcode: '0123456789012' },
    { id: 'b', sku: 'wipe-1', barcode: null },
    { id: 'c', sku: 'DUP', barcode: '999' }, { id: 'd', sku: 'OTHER', barcode: '999' },
  ];
  assert.deepEqual(findScanned(catalog, '123456789012').map(item => item.id), ['a']);
  assert.deepEqual(findScanned(catalog, 'heinz').map(item => item.id), ['a']);
  assert.deepEqual(findScanned(catalog, 'WIPE-1').map(item => item.id), ['b']);
  assert.equal(findScanned(catalog, '999').length, 2);
  assert.equal(findScanned(catalog, 'nothing').length, 0);
  assert.equal(findScanned(catalog, '').length, 0);
});

test('expiry dates: real dates only, with a plain-language label', () => {
  const { isCalendarDate, expiryLabel, stockAlertSummary, stockAlertsPath } = load(base + 'stock-alerts.ts');
  assert.equal(isCalendarDate('2027-06-30'), true);
  assert.equal(isCalendarDate('2027-02-31'), false);
  assert.equal(isCalendarDate('30/06/2027'), false);
  assert.equal(isCalendarDate(''), false);
  const now = Date.UTC(2026, 11, 28, 10);
  assert.equal(expiryLabel('2026-12-28', now), 'Expires today');
  assert.equal(expiryLabel('2026-12-29', now), 'Expires in 1 day');
  assert.equal(expiryLabel('2027-01-10', now), 'Expires in 13 days');
  assert.equal(expiryLabel('2026-12-27', now), 'Expired yesterday');
  assert.equal(expiryLabel('2026-12-20', now), 'Expired 8 days ago');
  assert.equal(expiryLabel('2027-06-30', now), 'Expires 30 Jun 2027');
  assert.equal(expiryLabel(null, now), '');
  assert.equal(expiryLabel('not a date', now), '');
  assert.equal(stockAlertSummary(null), '');
  assert.equal(stockAlertSummary({ lowStockCount: 0, expiringCount: 0 }), '');
  assert.equal(stockAlertSummary({ lowStockCount: 1, expiringCount: 0 }), '1 product low on stock');
  assert.equal(stockAlertSummary({ lowStockCount: 3, expiringCount: 2 }), '3 products low on stock · 2 expired or expiring soon');
  assert.equal(stockAlertsPath({ businessId: 'b 1', branchId: 'x/2' }), 'inventory/alerts?businessId=b%201&branchId=x%2F2');
});

test('subscription payment pages: only the real provider for the current environment is opened', () => {
  const { trustedCheckout, profitNeedsPlan, verificationMessage } = load(base + 'billing-rules.ts');
  assert.equal(trustedCheckout('https://sdk.monnify.com/checkout/MNFY|12|20261228|000001', 'live'), true);
  assert.equal(trustedCheckout('https://checkout.monnify.com/pay?ref=abc', 'live'), true);
  assert.equal(trustedCheckout('https://sandbox.sdk.monnify.com/checkout/MNFY|12|20261228|000001', 'test'), true);
  // A practice link is not accepted as live, and the other way round.
  assert.equal(trustedCheckout('https://sandbox.sdk.monnify.com/checkout/x', 'live'), false);
  assert.equal(trustedCheckout('https://sdk.monnify.com/checkout/x', 'test'), false);
  // Look-alikes, the old provider, plain http and odd shapes are refused.
  for (const bad of ['https://sdk.monnify.com.evil.example/checkout/x', 'https://evil.example/https://sdk.monnify.com/',
    'https://user@sdk.monnify.com/x', 'https://sdk.monnify.com@evil.example/x', 'http://sdk.monnify.com/x',
    'https://checkout.paystack.com/abc123', 'javascript:alert(1)', '', null, undefined, 42]) {
    assert.equal(trustedCheckout(bad, 'live'), false, String(bad));
  }
  assert.equal(trustedCheckout('https://sdk.monnify.com/checkout/x', null), false);

  assert.equal(profitNeedsPlan('Gross-profit overview requires a higher active KASSA subscription plan.'), true);
  assert.equal(profitNeedsPlan('Missing permission: View financial overview'), false);
  assert.equal(profitNeedsPlan(''), false);

  assert.match(verificationMessage('SUCCEEDED'), /active/);
  assert.match(verificationMessage('PENDING'), /not received yet/);
  assert.match(verificationMessage('FAILED'), /did not go through/);
  assert.match(verificationMessage('PARTIALLY_PAID'), /partially paid/);
});

test('plans are sold only in an Android build that is not going to Google Play', () => {
  const { plansSoldInApp } = load(base + 'billing-rules.ts');
  assert.equal(plansSoldInApp('android', undefined), true, 'an APK shared directly sells plans');
  assert.equal(plansSoldInApp('android', ''), true);
  assert.equal(plansSoldInApp('android', '0'), false, 'the Play Store build does not');
  for (const setting of [undefined, '', '0', '1']) {
    assert.equal(plansSoldInApp('ios', setting), false, 'iPhone never sells plans');
    assert.equal(plansSoldInApp('web', setting), false);
  }
  // The store profile is the one that turns it off; the profiles for direct sharing leave it on.
  const eas = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'eas.json'), 'utf8'));
  assert.equal(eas.build.production.env.EXPO_PUBLIC_KASSA_SELLS_PLANS, '0');
  assert.equal(eas.build.production.android.buildType, 'app-bundle');
  for (const profile of ['preview', 'development']) assert.equal(eas.build[profile].env.EXPO_PUBLIC_KASSA_SELLS_PLANS, undefined);
  // Both screens take the decision from the same place, with the variable written out so Expo can inline it.
  for (const file of ['settings.tsx', 'index.tsx']) {
    const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'app', 'cashier', file), 'utf8');
    assert.ok(source.includes('plansSoldInApp(Platform.OS, process.env.EXPO_PUBLIC_KASSA_SELLS_PLANS)'), file);
  }
});

test('every build of the app carries the support phone and email', () => {
  const eas = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'eas.json'), 'utf8'));
  for (const [name, profile] of Object.entries(eas.build)) {
    assert.equal(profile.env.EXPO_PUBLIC_KASSA_SUPPORT_PHONE, '+234 906 021 1353', name);
    assert.equal(profile.env.EXPO_PUBLIC_KASSA_SUPPORT_EMAIL, 'chat@kassa.com.ng', name);
  }
});
