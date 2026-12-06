// Deploys, exports, starts, and runs a brand-new war in one command.
// Usage: node new-war.mjs [rounds=30] [label] [title] [--no-run]
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(DIR, '..');
const DEP_DIR = path.join(ROOT, 'contracts/deployments');

const ROMAN = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'];
function nextWarNumber() {
  let max = 1;
  for (const f of fs.readdirSync(DEP_DIR)) {
    if (!f.endsWith('.json') || f.includes('-v1')) continue;
    try {
      const d = JSON.parse(fs.readFileSync(path.join(DEP_DIR, f), 'utf8'));
      const m = String(d.ensName || '').match(/^war(\d+)\./i);
      if (m) max = Math.max(max, Number(m[1]));
    } catch {}
  }
  return max + 1;
}

const args = process.argv.slice(2).filter((a) => a !== '--no-run');
const noRun = process.argv.includes('--no-run');
const rounds = Number(args[0] ?? 30);
const n = nextWarNumber();
const label = args[1] || `war${n}`;
const gameId = `samrajya${n}`;
const title = args[2] || `War ${ROMAN[n] || n}`;

const env = { ...process.env, GAME: gameId, WAR: label, GAME_TITLE: title };
console.log(`=== Launching ${title} (${label}.samrajya.eth, id=${gameId}, rounds=${rounds || 'unlimited'}) ===`);

execFileSync(process.execPath, [path.join(DIR, 'deploy-v2.mjs')], { cwd: DIR, env, stdio: 'inherit' });
execFileSync(process.execPath, [path.join(DIR, 'start.mjs'), String(rounds)], { cwd: DIR, env, stdio: 'inherit' });
execFileSync(process.execPath, [path.join(DIR, 'export-web.mjs')], { cwd: DIR, env, stdio: 'inherit' });

console.log(`=== ${title} is live! Watch at /war.html?game=${gameId} ===`);
if (!noRun) {
  const child = spawn(process.execPath, [path.join(DIR, 'run.mjs')], { cwd: DIR, env, stdio: 'inherit' });
  child.on('exit', (code) => process.exit(code ?? 0));
}
