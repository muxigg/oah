// Read-only helper for inspecting the installed DSH documentation from its ASAR bundle.
import { spawnSync } from 'node:child_process';

const mode = process.argv[2] || 'list';
const target = process.argv[3] || '';
const extra = process.argv.slice(4);
const inner = `
const fs = require('node:fs');
const path = require('node:path');
const root = process.argv[1];
const mode = process.argv[2];
const target = process.argv[3] || '';
const extra = process.argv.slice(4);
function walk(dir, depth, visit) {
  if (depth > 4 || !fs.existsSync(dir)) return;
  for (const e of fs.readdirSync(dir, { withFileTypes: true }).slice(0, 300)) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, depth + 1, visit); else visit(p);
  }
}
if (mode === 'dirs') {
  const dir = path.resolve(root, target || '.');
  for (const e of fs.readdirSync(dir, { withFileTypes: true }).slice(0, 400)) {
    console.log((e.isDirectory() ? 'DIR  ' : 'FILE ') + e.name);
  }
} else if (mode === 'list') {
  const dir = path.resolve(root, target || '.');
  walk(dir, 0, (p) => console.log(p));
} else if (mode === 'search') {
  const base = path.resolve(root, target || 'docs');
  const needles = extra.map((x) => x.toLowerCase());
  walk(base, 0, (p) => {
    if (!/\\.(md|json|ya?ml|ts|js)$/i.test(p)) return;
    if (fs.statSync(p).size > 1500000) return;
    const lines = fs.readFileSync(p, 'utf8').split(/\\r?\\n/);
    let hits = 0;
    lines.forEach((line, i) => {
      const lower = line.toLowerCase();
      if (needles.some((n) => lower.includes(n))) {
        if (hits < 12) console.log(p.slice(root.length + 1) + ':' + (i + 1) + ': ' + line.slice(0, 300));
        hits++;
      }
    });
  });
} else if (mode === 'read') {
  const file = path.resolve(root, target);
  const lines = fs.readFileSync(file, 'utf8').split(/\\r?\\n/);
  const start = Number(extra[0] || 1) - 1;
  const count = Number(extra[1] || 200);
  for (let i = start; i < Math.min(lines.length, start + count); i++) console.log(String(i + 1).padStart(5) + ' ' + lines[i]);
}
`;
const result = spawnSync(process.env.DSH_NODE_EXECUTABLE || '', ['-e', inner, '--', process.env.DSH_INSTALL_DIR || '', mode, target, ...extra], {
  env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
  encoding: 'utf8',
  windowsHide: true,
  maxBuffer: 32 * 1024 * 1024,
});
process.stdout.write(result.stdout || '');
process.stderr.write(result.stderr || '');
process.exitCode = result.status ?? 1;
