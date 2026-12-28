import { defineConfig } from 'vite';
import { resolve, basename, join } from 'node:path';
import { createReadStream, readFileSync, readdirSync, mkdirSync, copyFileSync } from 'node:fs';

// Serve the production clean URLs (vercel.json `rewrites`) locally too, so a
// reload on /home, /rating or /game keeps working in dev and preview.
const rewrites = new Map(JSON.parse(readFileSync(new URL('./vercel.json', import.meta.url), 'utf8')).rewrites.map(({ source, destination }) => [source, destination]));
const cleanRoutes = {
  name: 'clean-routes',
  configureServer(server) { server.middlewares.use(rewriteCleanRoutes); },
  configurePreviewServer(server) { server.middlewares.use(rewriteCleanRoutes); },
};
function rewriteCleanRoutes(req, _res, next) {
  const destination = rewrites.get(req.url?.split('?')[0]);
  if (destination) req.url = req.url.replace(req.url.split('?')[0], destination);
  next();
}
// Only the single-threaded Stockfish builds are shipped. The full network is
// fetched lazily for King; the much smaller lite engine serves levels 1–5.
const stockfishDir = resolve('node_modules/stockfish/src');
const stockfishFiles = () => readdirSync(stockfishDir).filter(name => /^stockfish-17\.1-(?:lite-single-03e3232\.(?:js|wasm)|single-a496a04(?:\.js|-part-[0-5]\.wasm))$/.test(name));
const stockfishAssets = {
  name: 'stockfish-assets',
  configureServer(server) { server.middlewares.use(serveStockfish); },
  configurePreviewServer(server) { server.middlewares.use(serveStockfish); },
  writeBundle({ dir }) { const target = join(dir, 'stockfish'); mkdirSync(target, { recursive:true }); for (const name of stockfishFiles()) copyFileSync(join(stockfishDir, name), join(target, name)); copyFileSync(resolve('node_modules/stockfish/Copying.txt'), join(target, 'COPYING.txt')); },
};
function serveStockfish(req, res, next) {
  const path = req.url?.split('?')[0];
  if (!path?.startsWith('/stockfish/')) return next();
  const file = basename(path);
  if (file === 'COPYING.txt') { res.setHeader('Content-Type','text/plain; charset=utf-8'); createReadStream(resolve('node_modules/stockfish/Copying.txt')).pipe(res); return; }
  if (!stockfishFiles().includes(file)) return next();
  res.setHeader('Content-Type', file.endsWith('.wasm') ? 'application/wasm' : 'text/javascript');
  createReadStream(join(stockfishDir, file)).pipe(res);
}
export default defineConfig({
  plugins: [cleanRoutes, stockfishAssets],
  build: { rollupOptions: { input: { main: resolve('index.html'), demo: resolve('pages/play.html'), game: resolve('pages/game.html'), bot: resolve('pages/bot-game.html'), watch: resolve('pages/watch.html'), archive: resolve('pages/archive.html'), puzzles: resolve('pages/puzzles.html'), correspondence: resolve('pages/correspondence.html'), about: resolve('pages/about.html') } } },
  server: { host: '0.0.0.0', allowedHosts: ['.e2b.app'] },
  preview: { host: '0.0.0.0', allowedHosts: ['.e2b.app'] },
});
