// Copies the deployment addresses and ABIs the website needs into web/public.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, artifact, gameAbi, loadDeployment } from './lib/chain.mjs';

const out = path.join(ROOT, 'web/public');
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, 'deployment.json'), JSON.stringify(loadDeployment(), null, 2));
fs.writeFileSync(
  path.join(out, 'abi.json'),
  JSON.stringify({ game: gameAbi(), bank: artifact('Bank').abi, resolver: artifact('SamrajyaResolver').abi, names: artifact('SamrajyaNames').abi }),
);
console.log('exported deployment + ABIs to web/public');
