// The on-chain WarDirectory: every war's deployment record, so nothing depends on a server's disk.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, publicClient, artifact } from './chain.mjs';

const DEP_DIR = path.join(ROOT, 'contracts/deployments');
const DIR_FILE = path.join(ROOT, 'agents/war-directory.json');
const ABI = artifact('WarDirectory').abi;
export const directoryAddress = () => (fs.existsSync(DIR_FILE) ? JSON.parse(fs.readFileSync(DIR_FILE)).address : null);

/** All wars listed on-chain: [{ id, dep }] */
export async function listWars() {
  const address = directoryAddress();
  if (!address) return [];
  const ids = await publicClient.readContract({ address, abi: ABI, functionName: 'ids' });
  return Promise.all(ids.map(async (id) => ({ id, dep: JSON.parse(await publicClient.readContract({ address, abi: ABI, functionName: 'record', args: [id] })) })));
}

/** Make sure contracts/deployments/<id>.json exists locally (restores it from the chain after a restart). */
export async function restoreWar(id) {
  const file = path.join(DEP_DIR, `${id}.json`);
  if (fs.existsSync(file)) return true;
  const w = (await listWars()).find((x) => x.id === id);
  if (!w) return false;
  fs.writeFileSync(file, JSON.stringify(w.dep, null, 2));
  return true;
}

/** Restore every listed war that this machine doesn't have yet. */
export async function restoreAll() {
  const out = [];
  for (const w of await listWars()) {
    const file = path.join(DEP_DIR, `${w.id}.json`);
    if (!fs.existsSync(file)) { fs.writeFileSync(file, JSON.stringify(w.dep, null, 2)); out.push(w.id); }
  }
  return out;
}

/** Store a war's deployment record on-chain (admin only). */
export async function publishWar(w, id) {
  const { send } = await import('./chain.mjs');
  const dep = JSON.parse(fs.readFileSync(path.join(DEP_DIR, `${id}.json`)));
  return send(w, { address: directoryAddress(), abi: ABI, functionName: 'set', args: [id, JSON.stringify(dep)] }, `directory: ${id}`);
}
