const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

// The spreadsheet reader and the product import rules, without a browser.
function loadSource(relativePath, aliases = {}) {
  const filename = path.resolve(__dirname, '..', relativePath);
  const { outputText } = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    fileName: filename,
  });
  const mod = { exports: {} };
  new Function('require', 'module', 'exports', outputText)(
    name => Object.hasOwn(aliases, name) ? aliases[name] : require(name), mod, mod.exports,
  );
  return mod.exports;
}
const csv = loadSource('src/lib/csv.ts');
const imp = loadSource('src/lib/product-import.ts', { '@/lib/csv': csv });

test('CSV reader handles quotes, line breaks in cells, Excel marks and other separators', () => {
  assert.deepEqual(
    csv.parseCsv('\uFEFFa,b\r\n1,"x, y"\r\n"line\nbreak","he said ""hi"""\r\n\r\n,,\r\n'),
    [['a', 'b'], ['1', 'x, y'], ['line\nbreak', 'he said "hi"']]);
  assert.deepEqual(csv.parseCsv('a;b\n1;2'), [['a', 'b'], ['1', '2']]);
  assert.deepEqual(csv.parseCsv('a\tb\n1\t2'), [['a', 'b'], ['1', '2']]);
  assert.deepEqual(csv.parseCsv(csv.toCsv([['x', 'y'], ['1,5', 'q"z']])), [['x', 'y'], ['1,5', 'q"z']]);
});

test('CSV writer neutralises cells a spreadsheet would run as formulas', () => {
  assert.equal(csv.csvCell('=SUM(A1)'), "'=SUM(A1)");
  assert.equal(csv.csvCell('@cmd'), "'@cmd");
  assert.equal(csv.csvCell('a,"b"'), '"a,""b"""');
  assert.equal(csv.csvCell(12), '12');
});

test('the template is itself a valid import', () => {
  const parsed = imp.parseProductImport(imp.importTemplate());
  assert.equal(parsed.ok, true);
  assert.equal(parsed.rows.length, 2);
  const first = parsed.rows[0];
  assert.deepEqual([first.line, first.values.name, first.values.sellingPrice, first.values.expiryDate, first.problem],
    [2, 'Peak Milk 400g', '4500', '2027-08-31', '']);
});

test('headings are matched loosely, rows are numbered as in the file, and problems are named', () => {
  const parsed = imp.parseProductImport(
    'Item Name,Product Code,Department,PRICE,Qty,Best before,Colour\n' +
    'Rice 50kg,RICE-50,Food,"85,000",12,31/3/2027,white\n' +
    ',NO-NAME,Food,10,1,,\n' +
    'Beans,BEANS,Food,abc,1,,');
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.ignoredColumns, ['Colour']);
  const rice = parsed.rows[0].values;
  assert.deepEqual([rice.sku, rice.category, rice.sellingPrice, rice.currentStock, rice.expiryDate, parsed.rows[0].problem],
    ['RICE-50', 'Food', '85,000', '12', '2027-03-31', '']);
  assert.equal(parsed.rows[1].line, 3);
  assert.match(parsed.rows[1].problem, /name is missing/);
  assert.match(parsed.rows[2].problem, /Selling price/);
});

test('a file without the required headings or without rows is refused with a reason', () => {
  const missing = imp.parseProductImport('Name,Qty\nRice,2');
  assert.equal(missing.ok, false);
  assert.match(missing.message, /SKU, Category, Selling price/);
  assert.equal(imp.parseProductImport('Name,SKU,Category,Price').ok, false);
  const tooMany = imp.parseProductImport('Name,SKU,Category,Price\n' + 'a,b,c,1\n'.repeat(imp.IMPORT_MAX_ROWS + 1));
  assert.equal(tooMany.ok, false);
  assert.match(tooMany.message, /at most/);
});

test('dates and the error report', () => {
  assert.equal(imp.normaliseDate('1-2-2027'), '2027-02-01');
  assert.equal(imp.normaliseDate('2027-02-01'), '2027-02-01');
  assert.match(imp.errorReport([{ line: 3, sku: 'A', name: 'B', reason: 'C, "d"' }]), /3,A,B,"C, ""d"""/);
});
