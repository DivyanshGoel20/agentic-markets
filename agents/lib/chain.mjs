// Shared chain helpers: clients, artifacts, and sends that ask Sepolia itself for gas.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { createPublicClient, createWalletClient, http, encodeDeployData } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
dotenv.config({ path: path.join(ROOT, '.env') });

export const RPC = process.env.SEPOLIA_RPC_URL;
export const publicClient = createPublicClient({ chain: sepolia, transport: http(RPC, { retryCount: 5, timeout: 60_000 }) });

export function wallet(pk) {
  const account = privateKeyToAccount(pk);
  return { account, client: createWalletClient({ account, chain: sepolia, transport: http(RPC, { retryCount: 5, timeout: 60_000 }) }) };
}

// Compiled contracts: from a local Foundry build if present, else the copies shipped in agents/artifacts
// (so a server without Foundry, e.g. Render, can still deploy new wars).
export function artifact(file, name = file) {
  const built = path.join(ROOT, 'contracts/out', `${file}.sol`, `${name}.json`);
  if (fs.existsSync(built)) {
    const j = JSON.parse(fs.readFileSync(built));
    return { abi: j.abi, bytecode: j.bytecode.object };
  }
  return JSON.parse(fs.readFileSync(path.join(ROOT, 'agents/artifacts', `${file}.${name}.json`)));
}

// which game: GAME=<name> picks contracts/deployments/<name>.json (default: sepolia.json, the main game)
export const deploymentsPath = path.join(ROOT, 'contracts/deployments', `${process.env.GAME || 'sepolia'}.json`);
export const loadDeployment = () => JSON.parse(fs.readFileSync(deploymentsPath));

const BUFFER = 1.35;
const CAP = 99_000_000n; // per-transaction gas cap on Sepolia (raised to 100M by Glamsterdam)

// Sends one transaction with a gas limit taken from Sepolia's own estimate (plus a buffer).
export async function send(w, { address, abi, functionName, args = [], value }, label = functionName) {
  const est = await publicClient.estimateContractGas({ account: w.account, address, abi, functionName, args, value });
  let gas = BigInt(Math.ceil(Number(est) * BUFFER));
  if (gas > CAP) gas = CAP;
  const hash = await w.client.writeContract({ address, abi, functionName, args, value, gas });
  const r = await publicClient.waitForTransactionReceipt({ hash, timeout: 180_000 });
  if (r.status !== 'success') throw new Error(`${label} failed: ${hash}`);
  console.log(`  ✓ ${label}  gas ${r.gasUsed}  ${hash}`);
  return r;
}

export async function deploy(w, { abi, bytecode }, args = [], label = 'deploy') {
  const data = encodeDeployData({ abi, bytecode, args });
  const est = await publicClient.estimateGas({ account: w.account, data });
  const gas = BigInt(Math.ceil(Number(est) * BUFFER));
  const hash = await w.client.sendTransaction({ data, gas: gas > CAP ? CAP : gas });
  const r = await publicClient.waitForTransactionReceipt({ hash, timeout: 180_000 });
  if (r.status !== 'success' || !r.contractAddress) throw new Error(`${label} failed: ${hash}`);
  console.log(`  ✓ ${label} ${r.contractAddress}  gas ${r.gasUsed}`);
  return r.contractAddress;
}

export async function rawSend(w, { to, data, value }, label) {
  const est = await publicClient.estimateGas({ account: w.account, to, data, value });
  const gas = BigInt(Math.ceil(Number(est) * BUFFER));
  const hash = await w.client.sendTransaction({ to, data, value, gas: gas > CAP ? CAP : gas });
  const r = await publicClient.waitForTransactionReceipt({ hash, timeout: 180_000 });
  if (r.status !== 'success') throw new Error(`${label} failed: ${hash}`);
  console.log(`  ✓ ${label}  gas ${r.gasUsed}`);
  return r;
}

// The game's full ABI: router + every facet (the router forwards facet calls).
export function gameAbi() {
  const seen = new Set();
  const out = [];
  for (const [f, n] of [['Samrajya', 'Samrajya'], ['Facets', 'SetupFacet'], ['Facets', 'ActionFacet'], ['Facets', 'DiplomacyFacet'], ['Facets', 'ViewFacet'], ['Facets', 'ChronicleFacet']]) {
    for (const x of artifact(f, n).abi) {
      if (x.type === 'constructor' || x.type === 'fallback') continue;
      const k = x.type + ':' + x.name + '(' + (x.inputs || []).map((i) => i.type).join(',') + ')';
      if (!seen.has(k)) { seen.add(k); out.push(x); }
    }
  }
  return out;
}

// Sends independent transactions back-to-back with explicit nonces, then waits for all of them.
// item: { address, abi, functionName, args, value, label } or { deploy: artifact, args, label } or { to, value, label }
export async function batch(w, items) {
  let nonce = await publicClient.getTransactionCount({ address: w.account.address, blockTag: 'pending' });
  const sent = [];
  for (const it of items) {
    let gas, hash;
    if (it.deploy) {
      const data = encodeDeployData({ abi: it.deploy.abi, bytecode: it.deploy.bytecode, args: it.args || [] });
      gas = await publicClient.estimateGas({ account: w.account, data });
      gas = BigInt(Math.min(Math.ceil(Number(gas) * BUFFER), Number(CAP)));
      hash = await w.client.sendTransaction({ data, gas, nonce });
    } else if (it.functionName) {
      gas = await publicClient.estimateContractGas({ account: w.account, address: it.address, abi: it.abi, functionName: it.functionName, args: it.args || [], value: it.value });
      gas = BigInt(Math.min(Math.ceil(Number(gas) * BUFFER), Number(CAP)));
      hash = await w.client.writeContract({ address: it.address, abi: it.abi, functionName: it.functionName, args: it.args || [], value: it.value, gas, nonce });
    } else {
      gas = await publicClient.estimateGas({ account: w.account, to: it.to, value: it.value, data: it.data });
      hash = await w.client.sendTransaction({ to: it.to, value: it.value, data: it.data, gas: BigInt(Math.ceil(Number(gas) * BUFFER)), nonce });
    }
    nonce++;
    sent.push({ it, hash });
  }
  const out = [];
  for (const { it, hash } of sent) {
    const r = await publicClient.waitForTransactionReceipt({ hash, timeout: 600_000 });
    if (r.status !== 'success') throw new Error(`${it.label} failed: ${hash}`);
    console.log(`  ✓ ${it.label}${r.contractAddress ? ' ' + r.contractAddress : ''}  gas ${r.gasUsed}`);
    out.push(r);
  }
  return out;
}
