import path from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Keep worktrees, browser profiles and screenshots out of the frontend watcher.
// Scope exclusions to the project root so that e.g. src/data still gets HMR.
const ignored = [path.resolve('data'), path.resolve('screenshots')];
if (process.env.OAH_DATA_DIR) {
  const dir = path.relative(process.cwd(), process.env.OAH_DATA_DIR);
  if (dir && dir !== '..' && !dir.startsWith('..' + path.sep) && !path.isAbsolute(dir)) {
    ignored.push(path.resolve(dir));
  }
}

export default defineConfig({
  plugins: [react()],
  build: {
    outDir: 'dist/client',
    emptyOutDir: true,
  },
  server: {
    port: 5173,
    watch: { ignored },
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:4317',
        changeOrigin: true,
      },
    },
  },
});
