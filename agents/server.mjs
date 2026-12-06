// Lightweight HTTP runner server so both localhost and the Vercel frontend can:
// - deploy & start a new war (POST /api/new-war)
// - start/keep AI generals running for any war (POST /api/run-agents)
// - read live turn status (GET /api/live-status)
// Usage: node server.mjs   (listens on PORT=8787)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { restoreAll, restoreWar } from './lib/directory.mjs';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(DIR, '..');
const PUB = path.join(ROOT, 'web/public');
const PORT = Number(process.env.PORT || 8787);

let job = null;
const runners = new Map();

async function refreshFromChain() {
  try {
    const restored = await restoreAll();
    if (restored.length) console.log('[server] restored wars from the WarDirectory:', restored.join(', '));
    execFileSync(process.execPath, [path.join(DIR, 'export-web.mjs')], { cwd: DIR, stdio: 'ignore' });
  } catch (e) { console.log('[server] directory refresh failed', e.message); }
}

async function ensureRunner(gameId) {
  if (!gameId || runners.has(gameId)) return false;
  if (!(await restoreWar(gameId).catch(() => false))) { console.log(`[server] unknown war ${gameId}`); return false; }
  console.log(`[server] starting run.mjs for ${gameId}`);
  const child = spawn(process.execPath, [path.join(DIR, 'run.mjs')], {
    cwd: DIR,
    env: { ...process.env, GAME: String(gameId) },
    stdio: 'inherit',
  });
  runners.set(gameId, child);
  child.on('exit', (code) => {
    console.log(`[server] run.mjs for ${gameId} exited (${code})`);
    runners.delete(gameId);
  });
  return true;
}

const readBody = (req) => new Promise((resolve) => {
  let b = '';
  req.on('data', (c) => { b += c; });
  req.on('end', () => { try { resolve(JSON.parse(b || '{}')); } catch { resolve({}); } });
});

const server = http.createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Content-Type', 'application/json');
  if (req.method === 'OPTIONS') { res.statusCode = 204; res.end(); return; }

  const url = (req.url || '/').split('?')[0];

  if (url === '/api/health') {
    res.end(JSON.stringify({ ok: true, runners: [...runners.keys()] }));
    return;
  }

  if (url === '/api/live-status') {
    try { res.end(fs.readFileSync(path.join(PUB, 'live-status.json'), 'utf8')); }
    catch { res.end('null'); }
    return;
  }

  if (url === '/api/games') {
    await refreshFromChain();
    try { res.end(fs.readFileSync(path.join(PUB, 'games.json'), 'utf8')); }
    catch { res.end('[]'); }
    return;
  }

  if (url.startsWith('/api/games/')) {
    const id = url.slice('/api/games/'.length).replace(/[^a-z0-9_-]/gi, '');
    try { res.end(fs.readFileSync(path.join(PUB, 'games', id, 'deployment.json'), 'utf8')); }
    catch { res.statusCode = 404; res.end(JSON.stringify({ error: 'Not found' })); }
    return;
  }

  if (url === '/api/run-agents' && req.method === 'POST') {
    const params = await readBody(req);
    const gameId = String(params.gameId || '').replace(/[^a-z0-9_-]/gi, '');
    const started = await ensureRunner(gameId);
    res.end(JSON.stringify({ ok: true, gameId, started, active: runners.has(gameId) }));
    return;
  }

  if (url === '/api/new-war') {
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
    const params = await readBody(req);
    const rounds = String(Math.max(0, Number(params.rounds ?? 30) || 0));
    const args = [path.join(DIR, 'new-war.mjs'), rounds, '--no-run'];
    if (params.label) args.push(String(params.label).replace(/[^a-z0-9_-]/gi, ''));
    if (params.title) args.push(String(params.title).slice(0, 40));

    job = { running: true, done: false, error: null, gameId: null, log: '' };
    const child = spawn(process.execPath, args, { cwd: DIR });
    const append = (chunk) => {
      const s = chunk.toString();
      process.stdout.write(s);
      job.log = (job.log + s).slice(-12000);
      const m = s.match(/\/war\.html\?game=([a-z0-9_-]+)/i);
      if (m) {
        job.gameId = m[1];
        job.done = true;
        ensureRunner(m[1]);
      }
    };
    child.stdout.on('data', append);
    child.stderr.on('data', append);
    child.on('exit', (code) => {
      job.running = false;
      if (code && !job.done) job.error = `Exited with code ${code}`;
    });
    res.end(JSON.stringify({ ok: true, started: true }));
    return;
  }

  res.statusCode = 404;
  res.end(JSON.stringify({ error: 'Not found' }));
});

refreshFromChain();
server.listen(PORT, '0.0.0.0', () => {
  console.log(`Samrajya runner server listening on http://localhost:${PORT}`);
});
