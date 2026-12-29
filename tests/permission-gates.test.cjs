const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

// Page gates must ask for a permission that the starter roles can actually hold.
const root = path.resolve(__dirname, '..');
function loadSource(relativePath, stubs = {}) {
  const filename = path.join(root, relativePath);
  const { outputText } = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }, fileName: filename,
  });
  const mod = { exports: {} };
  new Function('require', 'module', 'exports', outputText)(name => stubs[name] ?? require(name), mod, mod.exports);
  return mod.exports;
}
const permissions = loadSource('src/lib/kassa-permissions.ts');
const { DEFAULT_STAFF_ROLES } = loadSource('backend/src/staff-branches/default-staff-roles.ts');
const role = name => ({ myRole: name, myPermissions: DEFAULT_STAFF_ROLES.find(item => item.name === name).permissions });

// Every page gate in the web app, read from the layout files themselves.
const gates = fs.readdirSync(path.join(root, 'src/app'), { withFileTypes: true })
  .filter(entry => entry.isDirectory() && fs.existsSync(path.join(root, 'src/app', entry.name, 'layout.tsx')))
  .map(entry => ({ page: entry.name, match: /<KassaAccessGate permission="([^"]+)"/.exec(fs.readFileSync(path.join(root, 'src/app', entry.name, 'layout.tsx'), 'utf8')) }))
  .filter(gate => gate.match).map(gate => ({ page: gate.page, permission: gate.match[1] }));

test('no page is gated on the old combined sales permission, which no current role holds', () => {
  assert.ok(gates.length >= 8, 'expected to find the page gates');
  for (const gate of gates) assert.notEqual(gate.permission, 'Manage sales & transactions', gate.page);
});

test('a cashier can open New Sale, the scanner and Transactions; an inventory officer cannot sell', () => {
  const gate = page => gates.find(item => item.page === page).permission;
  for (const page of ['sales', 'scan', 'transactions']) {
    assert.equal(permissions.hasBusinessAccess(role('Cashier'), gate(page)), true, 'Cashier ' + page);
    assert.equal(permissions.hasBusinessAccess(role('Manager'), gate(page)), true, 'Manager ' + page);
  }
  assert.equal(permissions.hasBusinessAccess(role('Inventory Officer'), gate('scan')), false);
  assert.equal(permissions.hasBusinessAccess(role('Inventory Officer'), gate('products')), true);
  // Staff who still hold the old combined permission keep their access.
  const legacy = { myRole: 'Sales', myPermissions: ['Manage sales & transactions'] };
  for (const page of ['sales', 'scan', 'transactions']) assert.equal(permissions.hasBusinessAccess(legacy, gate(page)), true, 'legacy ' + page);
});
