import { resolve } from 'node:path';
import { spawn } from 'node:child_process';

let job = null;
const runners = new Map();

function ensureRunner(gameId) {
  if (!gameId || runners.has(gameId)) return false;
  const child = spawn(process.execPath, [resolve(__dirname, '../agents/run.mjs')], {
    cwd: resolve(__dirname, '../agents'),
    env: { ...process.env, GAME: String(gameId) },
    stdio: 'ignore',
    detached: false,
  });
  runners.set(gameId, child);
  child.on('exit', () => runners.delete(gameId));
  return true;
}

function newWarApi() {
  return {
    name: 'samrajya-new-war-api',
    configureServer(server) {
      server.middlewares.use('/api/run-agents', (req, res) => {
        res.setHeader('Content-Type', 'application/json');
        if (req.method !== 'POST') { res.statusCode = 405; res.end('{}'); return; }
        let body = '';
        req.on('data', (c) => { body += c; });
        req.on('end', () => {
          let params = {};
          try { params = JSON.parse(body || '{}'); } catch {}
          const gameId = String(params.gameId || '').replace(/[^a-z0-9_-]/gi, '');
          const started = ensureRunner(gameId);
          res.end(JSON.stringify({ ok: true, gameId, started, active: runners.has(gameId) }));
        });
      });
      server.middlewares.use('/api/new-war', (req, res) => {
        res.setHeader('Content-Type', 'application/json');
        if (req.method === 'GET') {
          res.end(JSON.stringify(job || { running: false, done: false, log: '' }));
          return;
        }
        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.end(JSON.stringify({ error: 'Method not allowed' }));
          return;
        }
        if (job?.running) {
          res.statusCode = 409;
          res.end(JSON.stringify({ error: 'A new war deployment is already in progress', ...job }));
          return;
        }
        let body = '';
        req.on('data', (c) => { body += c; });
        req.on('end', () => {
          let params = {};
          try { params = JSON.parse(body || '{}'); } catch {}
          const rounds = String(Math.max(0, Number(params.rounds ?? 30) || 0));
          const args = [resolve(__dirname, '../agents/new-war.mjs'), rounds];
          if (params.label) args.push(String(params.label).replace(/[^a-z0-9_-]/gi, ''));
          if (params.title) args.push(String(params.title).slice(0, 40));

          job = { running: true, done: false, error: null, gameId: null, log: '' };
          const child = spawn(process.execPath, args, { cwd: resolve(__dirname, '../agents') });
          const append = (chunk) => {
            const s = chunk.toString();
            job.log = (job.log + s).slice(-8000);
            const m = s.match(/\/war\.html\?game=([a-z0-9_-]+)/i);
            if (m) { job.gameId = m[1]; job.done = true; }
          };
          child.stdout.on('data', append);
          child.stderr.on('data', append);
          child.on('exit', (code) => {
            job.running = false;
            if (code && !job.done) job.error = `Exited with code ${code}`;
          });
          res.end(JSON.stringify({ ok: true, started: true }));
        });
      });
    },
  };
}

export default {
  plugins: [newWarApi()],
  build: { target: 'es2022', rollupOptions: { input: { main: resolve(__dirname, 'index.html'), war: resolve(__dirname, 'war.html') } } },
  server: { watch: { ignored: ['**/public/feed.json', '**/public/live-status.json'] } },
};
