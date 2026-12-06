// Deploys, exports, starts, and runs a brand-new war in one command.
// Usage: node new-war.mjs [rounds=30] [label] [title] [--no-run]
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { keccak256, toBytes, parseAbi } from 'viem';
import { publicClient, wallet } from './lib/chain.mjs';
import { restoreAll, publishWar } from './lib/directory.mjs';

await restoreAll().catch(() => {});

const DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(DIR, '..');
const DEP_DIR = path.join(ROOT, 'contracts/deployments');
const ROOT_REG = JSON.parse(fs.readFileSync(path.join(DEP_DIR, 'sepolia.json'), 'utf8')).rootRegistry;
const rootRegAbi = parseAbi(['function getExpiry(uint256 anyId) view returns (uint64)']);

const ROMAN = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'];
async function nextWarNumber() {
  let max = 1;
  for (const f of fs.readdirSync(DEP_DIR)) {
    if (!f.endsWith('.json') || f.includes('-v1')) continue;
    try {
      const d = JSON.parse(fs.readFileSync(path.join(DEP_DIR, f), 'utf8'));
      const m = String(d.ensName || '').match(/^war(\d+)\./i);
      if (m) max = Math.max(max, Number(m[1]));
    } catch {}
  }
  let n = max + 1;
  // Also skip any warN already registered on-chain (e.g. from a deploy that failed partway).
  // ENSv2 token ids are not label hashes, so ask by label hash for the expiry instead of ownerOf.
  const now = BigInt(Math.floor(Date.now() / 1000));
  for (;;) {
    const exp = await publicClient.readContract({ address: ROOT_REG, abi: rootRegAbi, functionName: 'getExpiry', args: [BigInt(keccak256(toBytes(`war${n}`)))] }).catch(() => 0n);
    if (exp > now) { n++; continue; }
    break;
  }
  return n;
}

const args = process.argv.slice(2).filter((a) => a !== '--no-run');
const noRun = process.argv.includes('--no-run');
const rounds = Number(args[0] ?? 30);
const n = await nextWarNumber();
const label = args[1] || `war${n}`;
const gameId = `samrajya${n}`;
const title = args[2] || `War ${ROMAN[n] || n}`;

const env = { ...process.env, GAME: gameId, WAR: label, GAME_TITLE: title };
console.log(`=== Launching ${title} (${label}.samrajya.eth, id=${gameId}, rounds=${rounds || 'unlimited'}) ===`);

execFileSync(process.execPath, [path.join(DIR, 'deploy-v2.mjs')], { cwd: DIR, env, stdio: 'inherit' });
execFileSync(process.execPath, [path.join(DIR, 'start.mjs'), String(rounds)], { cwd: DIR, env, stdio: 'inherit' });
execFileSync(process.execPath, [path.join(DIR, 'export-web.mjs')], { cwd: DIR, env, stdio: 'inherit' });
await publishWar(wallet(process.env.SEPOLIA_PRIVATE_KEY), gameId); // on-chain, so the war survives server restarts

console.log(`=== ${title} is live! Watch at /war.html?game=${gameId} ===`);
if (!noRun) {
  const child = spawn(process.execPath, [path.join(DIR, 'run.mjs')], { cwd: DIR, env, stdio: 'inherit' });
  child.on('exit', (code) => process.exit(code ?? 0));
}
