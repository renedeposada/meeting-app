const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

test('MAP.md lists every project file and has no broken links', () => {
  const root = path.join(__dirname, '../..');
  // Includes new files that aren't committed yet, but not ignored ones.
  const files = execFileSync(
    'git',
    ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', ':!:*node_modules/*'],
    { cwd: root, encoding: 'utf8' }
  ).split('\0').filter((file) => file && fs.existsSync(path.join(root, file)));
  const map = fs.readFileSync(path.join(root, 'MAP.md'), 'utf8');
  const links = [...map.matchAll(/\]\(([^)]+)\)/g)].map(([, link]) => link);

  assert.ok(files.length > 0);
  assert.deepEqual(files.filter((file) => !links.includes(file)), [], 'Add these files to MAP.md');
  assert.deepEqual(
    links.filter((link) => !fs.existsSync(path.join(root, link))),
    [],
    'MAP.md links to files that do not exist'
  );
});
