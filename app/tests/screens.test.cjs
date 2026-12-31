const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.join(__dirname, '../..');
const publicFolder = path.join(root, 'app/public');
const read = (...parts) => fs.readFileSync(path.join(...parts), 'utf8');
const screens = read(root, 'SCREEN.md');

test('SCREEN.md lists exactly the screens the app has', () => {
  const routes = [...read(publicFolder, 'app.js').matchAll(/router\.register\('([^']+)'/g)]
    .map(([, route]) => route.replace(/^admin-/, 'admin/'));
  // The overview table has each address in its second column, like `#vote/{category}`.
  const documented = [...screens.matchAll(/^\| \[[^\]]+\]\([^)]+\) \| `#([^`{]+?)\/?(?:\{[^`]*)?` \|/gm)]
    .map(([, address]) => address);
  assert.ok(routes.length > 0);
  assert.deepEqual(documented.sort(), routes.sort());
});

test('SCREEN.md mentions every button with a fixed label', () => {
  const folder = path.join(publicFolder, 'pages');
  const labels = fs.readdirSync(folder).flatMap((file) => (
    [...read(folder, file).matchAll(/<button\b[^>]*>\s*([^<>$]+?)\s*<\/button>/g)].map(([, label]) => label)
  ));
  assert.ok(labels.includes('Close Voting'));
  assert.deepEqual([...new Set(labels)].filter((label) => !screens.includes(label)), [], 'Add these buttons to SCREEN.md');
});
