// Copies every game's deployment and the ABIs the website needs into web/public.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, artifact, gameAbi } from './lib/chain.mjs';

const out = path.join(ROOT, 'web/public');
const depDir = path.join(ROOT, 'contracts/deployments');
const games = [];
for (const f of fs.readdirSync(depDir).sort()) {
  if (!f.endsWith('.json') || f.includes('-v1')) continue;
  const d = JSON.parse(fs.readFileSync(path.join(depDir, f)));
  if (d.version !== 2) continue;
  const id = f.replace('.json', '');
  fs.mkdirSync(path.join(out, 'games', id), { recursive: true });
  fs.writeFileSync(path.join(out, 'games', id, 'deployment.json'), JSON.stringify(d, null, 2));
  games.push({ id, title: d.title || d.ensName, ensName: d.ensName, game: d.game });
}
games.sort((a, b) => a.title.localeCompare(b.title, 'en', { numeric: true }));
fs.writeFileSync(path.join(out, 'games.json'), JSON.stringify(games, null, 2));
const main = JSON.parse(fs.readFileSync(path.join(depDir, 'sepolia.json')));
fs.writeFileSync(path.join(out, 'deployment.json'), JSON.stringify(main, null, 2));
fs.writeFileSync(path.join(out, 'abi.json'), JSON.stringify({ game: gameAbi(), bank: artifact('Bank').abi, resolver: artifact('SamrajyaResolver').abi, names: artifact('SamrajyaNames').abi }));
const dirFile = path.join(ROOT, 'agents/war-directory.json');
if (fs.existsSync(dirFile)) fs.copyFileSync(dirFile, path.join(out, 'war-directory.json'));
console.log('exported', games.map((g) => `${g.title} (${g.ensName})`).join(', '));
