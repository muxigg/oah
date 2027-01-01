import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const windowsDir = path.resolve(scriptDir, '..');
const repoRoot = path.resolve(windowsDir, '..');
const engineDir = path.join(windowsDir, 'engine');

function requireExists(target, hint) {
  if (!fs.existsSync(target)) throw new Error(`缺少 ${target}。${hint || ''}`);
}

requireExists(path.join(repoRoot, 'dist', 'client', 'index.html'), '请先运行 pnpm run build:ui。');
fs.rmSync(engineDir, { recursive: true, force: true });
fs.mkdirSync(engineDir, { recursive: true });

await build({
  absWorkingDir: repoRoot,
  entryPoints: [path.join(repoRoot, 'server', 'index.ts')],
  outfile: path.join(engineDir, 'server.mjs'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node24',
  packages: 'bundle',
  legalComments: 'none',
  banner: {
    js: [
      "import { createRequire as __woodlandCreateRequire } from 'node:module';",
      "import { fileURLToPath as __woodlandFileURLToPath } from 'node:url';",
      "import { dirname as __woodlandDirname } from 'node:path';",
      "const require = __woodlandCreateRequire(import.meta.url);",
      'const __filename = __woodlandFileURLToPath(import.meta.url);',
      'const __dirname = __woodlandDirname(__filename);',
    ].join('\n'),
  },
  logLevel: 'info',
});

fs.cpSync(path.join(repoRoot, 'dist', 'client'), path.join(engineDir, 'dist', 'client'), { recursive: true });
fs.cpSync(path.join(repoRoot, 'bin'), path.join(engineDir, 'bin'), { recursive: true });
fs.cpSync(path.join(repoRoot, 'examples'), path.join(engineDir, 'examples'), { recursive: true });
fs.mkdirSync(path.join(engineDir, 'server'), { recursive: true });
fs.copyFileSync(path.join(repoRoot, 'server', 'fix-worktree-acl.ps1'), path.join(engineDir, 'server', 'fix-worktree-acl.ps1'));
// diagnostics.ts and testRunner.ts locate this file next to the bundled entry.
fs.copyFileSync(path.join(repoRoot, 'server', 'wsl-test-runner.sh'), path.join(engineDir, 'wsl-test-runner.sh'));
if (fs.existsSync(path.join(repoRoot, 'LICENSE'))) {
  fs.copyFileSync(path.join(repoRoot, 'LICENSE'), path.join(engineDir, 'LICENSE'));
}

console.log(`Engine staged at ${engineDir}`);
