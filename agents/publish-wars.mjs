// Deploys the WarDirectory (once) and lists wars in it.  Usage: node publish-wars.mjs [id ...]  (default: all local wars)
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, wallet, artifact, deploy } from './lib/chain.mjs';
import { directoryAddress, publishWar } from './lib/directory.mjs';
const me = wallet(process.env.SEPOLIA_PRIVATE_KEY);
if (!directoryAddress()) {
  const address = await deploy(me, artifact('WarDirectory'), [], 'WarDirectory');
  fs.writeFileSync(path.join(ROOT, 'agents/war-directory.json'), JSON.stringify({ address }, null, 2));
}
let ids = process.argv.slice(2);
if (!ids.length) ids = fs.readdirSync(path.join(ROOT, 'contracts/deployments')).filter((f) => f.endsWith('.json') && !f.includes('-v1')).map((f) => f.replace('.json', ''));
for (const id of ids) await publishWar(me, id);
