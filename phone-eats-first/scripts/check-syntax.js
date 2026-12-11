// Syntax-check every JS file (server, lib, scripts, tests, browser code) without running it.
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const root = path.join(__dirname, '..');
const files = [];
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', 'data', '.git'].includes(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith('.js')) files.push(p);
  }
})(root);

// public/ is browser ES modules; older Node reads .js as CommonJS, so check a .mjs copy of those.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pef-check-'));
let bad = 0;
for (const f of files) {
  let target = f;
  if (path.relative(root, f).split(path.sep)[0] === 'public') {
    target = path.join(tmp, path.basename(f, '.js') + '.mjs');
    fs.copyFileSync(f, target);
  }
  try {
    execFileSync(process.execPath, ['--check', target], { stdio: 'pipe' });
  } catch (err) {
    bad++;
    console.error(`${path.relative(root, f)}\n${err.stderr}`);
  }
}
fs.rmSync(tmp, { recursive: true, force: true });
console.log(`${files.length - bad}/${files.length} files OK`);
process.exit(bad ? 1 : 0);
