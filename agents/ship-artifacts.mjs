// Copies the compiled contracts the scripts deploy into agents/artifacts (abi + bytecode only).
// Run after `forge build` whenever contracts change: node ship-artifacts.mjs
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './lib/chain.mjs';
const list = [['Resource'], ['Bank'], ['GateHook'], ['Samrajya'], ['SamrajyaNames'], ['SamrajyaResolver'], ['SamrajyaArmies'], ['MarketResolver'], ['WarDirectory'],
  ...['SetupFacet', 'ActionFacet', 'DiplomacyFacet', 'ViewFacet', 'ChronicleFacet'].map((n) => ['Facets', n])];
const out = path.join(ROOT, 'agents/artifacts');
fs.mkdirSync(out, { recursive: true });
for (const [file, name = file] of list) {
  const j = JSON.parse(fs.readFileSync(path.join(ROOT, 'contracts/out', `${file}.sol`, `${name}.json`)));
  fs.writeFileSync(path.join(out, `${file}.${name}.json`), JSON.stringify({ abi: j.abi, bytecode: j.bytecode.object }));
}
console.log('shipped', list.length, 'artifacts to agents/artifacts');
