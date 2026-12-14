import { defineConfig } from 'vite';
import { createReadStream, existsSync, readFileSync } from 'fs';
import { join, extname } from 'path';

const MIME: Record<string, string> = {
  '.json': 'application/json',
  '.geojson': 'application/json',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
};

// Serve the ../data directory at /data/ for browser-only dev (npm run vite)
function serveDataDir() {
  return {
    name: 'serve-data-dir',
    configureServer(server: any) {
      server.middlewares.use('/data/', (req: any, res: any, next: any) => {
        const rel = decodeURIComponent(req.url ?? '');
        const filePath = join(__dirname, 'data', rel);
        if (!existsSync(filePath)) return next();
        const mime = MIME[extname(filePath)] ?? 'application/octet-stream';
        res.setHeader('Content-Type', mime);
        createReadStream(filePath).pipe(res);
      });
    },
  };
}

// App version for the Settings footer when Tauri's getVersion() is unavailable (browser mode)
const pkgVersion: string = JSON.parse(readFileSync(join(__dirname, 'package.json'), 'utf-8')).version;

// https://vitejs.dev/config/
export default defineConfig({
  // Prevent vite from obscuring rust errors
  clearScreen: false,
  define: {
    __APP_VERSION__: JSON.stringify(pkgVersion),
  },
  plugins: [serveDataDir()],
  // Tauri expects a fixed port, fail if that port is not available
  server: {
    port: 1420,
    strictPort: true,
    // cargo build writes src-tauri/target while Vite runs; watching it crashed Vite with EBUSY
    watch: { ignored: ["**/src-tauri/target/**"] },
  },
  // Env variables starting with VITE_ are exposed to the source code
  envPrefix: ['VITE_', 'TAURI_'],
  build: {
    // Tauri uses Chromium on Windows and WebKit on macOS and Linux
    target: process.env.TAURI_PLATFORM == 'windows' ? 'chrome105' : 'safari13',
    // Don't minify for debug builds
    minify: !process.env.TAURI_DEBUG ? 'esbuild' : false,
    // Produce sourcemaps for debug builds
    sourcemap: !!process.env.TAURI_DEBUG,
  },
});
