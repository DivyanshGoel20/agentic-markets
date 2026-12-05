// Finishes a deploy whose first part (tokens, bank, hook, router + facets) is already on chain,
// sending independent transactions in parallel batches.
import fs from 'node:fs';
import path from 'node:path';
import { keccak256, toBytes, encodePacked, parseAbi, decodeEventLog, encodeFunctionData, parseEther } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { ROOT, publicClient, wallet, artifact, deploymentsPath, batch, gameAbi } from './lib/chain.mjs';

const P = JSON.parse(fs.readFileSync(path.join(ROOT, 'tools/partial.json')));
const { tokens, bank, hook, game } = P;
const ETH_REGISTRY = '0xD4eBcbBdF463C9c45784603Db0dDD499BC44A8B4';
const FACTORY = '0xDa70306C98E97eCe36F997a21368e53298572991';
const USER_REGISTRY_IMPL = '0x0822d199699f0a9D378617817a1439663234a126';
const POOL_MANAGER = '0xE03A1074c86CFeDd5C142C4F04F1a1536e203543';
const U = 10n ** 18n;
const ethRegistryAbi = parseAbi(['function getExpiry(uint256) view returns (uint64)', 'function setSubregistry(uint256,address)', 'function setResolver(uint256,address)']);
const factoryAbi = parseAbi(['function deployProxy(address implementation, uint256 salt, bytes data) returns (address)', 'event ProxyDeployed(address indexed sender, address indexed proxyAddress, uint256 salt, address implementation)']);
const userRegistryAbi = parseAbi(['function initialize((address account,uint256 roleBitmap)[] grants)', 'function setParent(address parent, string label)']);
const me = wallet(process.env.SEPOLIA_PRIVATE_KEY);
const label = process.env.ENS_LABEL || 'samrajya';
const agents = ['RED', 'GREEN', 'BLUE', 'YELLOW'].map((c) => privateKeyToAccount(process.env[`AGENT_${c}_KEY`]).address);
const flat = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/countries.flat.json')));
const RES = artifact('Resource'), BANK = artifact('Bank'), NAMES = artifact('SamrajyaNames'), RESOLVER = artifact('SamrajyaResolver');
const GAME = { abi: gameAbi() };
const lh = BigInt(keccak256(toBytes(label)));
const expiry = await publicClient.readContract({ address: ETH_REGISTRY, abi: ethRegistryAbi, functionName: 'getExpiry', args: [lh] });

console.log('phase 1: operators, map, players, names contract');
const ops = [];
for (const t of tokens) for (const op of [game, bank, me.account.address]) {
  const on = await publicClient.readContract({ address: t, abi: RES.abi, functionName: 'isOperator', args: [op] });
  if (!on) ops.push({ address: t, abi: RES.abi, functionName: 'setOperator', args: [op, true], label: `operator ${op.slice(0, 8)} on ${t.slice(0, 8)}` });
}
const count = await publicClient.readContract({ address: game, abi: GAME.abi, functionName: 'countryCount' });
const mapTx = [];
for (let s = Number(count); s < flat.tier.length; s += 35) {
  const e = Math.min(s + 35, flat.tier.length);
  mapTx.push({ address: game, abi: GAME.abi, functionName: 'addCountries', args: [flat.tier.slice(s, e), flat.res.slice(s, e), flat.coastal.slice(s, e), flat.mask.slice(s, e).map((m) => BigInt(m))], label: `countries ${s}-${e}` });
}
const [, ...r1] = [null, ...(await batch(me, [...ops, ...mapTx,
  { address: game, abi: GAME.abi, functionName: 'setPlayers', args: [agents, ['Red', 'Green', 'Blue', 'Yellow']], label: 'setPlayers' },
  { deploy: NAMES, args: [game, label], label: 'SamrajyaNames' },
]))];
const names = r1[r1.length - 1].contractAddress;

console.log('phase 2: liquidity, resolver, labels, registry');
const ops2 = [0, 1, 2, 3].map((i) => ({ address: tokens[i], abi: RES.abi, functionName: 'mint', args: [bank, (i === 3 ? 9000n : 3000n) * U], label: `seed bank ${i}` }));
const lbl = [];
for (let s = 0; s < flat.ids.length; s += 60) lbl.push({ address: names, abi: NAMES.abi, functionName: 'addCountryLabels', args: [flat.ids.slice(s, s + 60)], label: `labels ${s}` });
const ensOps = (1n << 0n) | (1n << 12n) | (1n << 16n);
const all = ensOps | (1n << 8n) | (1n << 20n) | (1n << 24n);
const initData = encodeFunctionData({ abi: userRegistryAbi, functionName: 'initialize', args: [[{ account: me.account.address, roleBitmap: all | (all << 128n) }, { account: names, roleBitmap: ensOps }]] });
const proxySalt = BigInt(keccak256(encodePacked(['string', 'uint256'], [label, BigInt(Date.now())])));
const r2 = await batch(me, [...ops2, ...lbl,
  { address: bank, abi: BANK.abi, functionName: 'setGame', args: [game], label: 'bank.setGame' },
  { address: names, abi: NAMES.abi, functionName: 'setGeneralLabels', args: [['red', 'green', 'blue', 'yellow']], label: 'general labels' },
  { deploy: RESOLVER, args: [game, names], label: 'SamrajyaResolver' },
  { address: FACTORY, abi: factoryAbi, functionName: 'deployProxy', args: [USER_REGISTRY_IMPL, proxySalt, initData], label: 'UserRegistry proxy' },
]);
const resolver = r2[r2.length - 2].contractAddress;
let registry;
for (const log of r2[r2.length - 1].logs) { try { const ev = decodeEventLog({ abi: factoryAbi, data: log.data, topics: log.topics }); if (ev.eventName === 'ProxyDeployed') registry = ev.args.proxyAddress; } catch {} }
console.log('  registry', registry, 'resolver', resolver);

console.log('phase 3: pools, wire samrajya.eth');
await batch(me, [
  { address: bank, abi: BANK.abi, functionName: 'initPools', args: [hook, 2000n * U], label: 'initPools (Uniswap v4)' },
  { address: ETH_REGISTRY, abi: ethRegistryAbi, functionName: 'setSubregistry', args: [lh, registry], label: 'samrajya.eth -> registry' },
  { address: ETH_REGISTRY, abi: ethRegistryAbi, functionName: 'setResolver', args: [lh, resolver], label: 'samrajya.eth -> resolver' },
  { address: names, abi: NAMES.abi, functionName: 'setRegistry', args: [registry, expiry, resolver], label: 'names.setRegistry' },
  { address: game, abi: GAME.abi, functionName: 'setWiring', args: [bank, names, '0x0000000000000000000000000000000000000000'], label: 'game.setWiring' },
  ...agents.map((a, i) => ({ to: a, value: parseEther('1'), label: `fund general ${i + 1}` })),
]);

try { await batch(me, [{ address: registry, abi: userRegistryAbi, functionName: 'setParent', args: [ETH_REGISTRY, label], label: 'setParent' }]); } catch (e) { console.log('  (setParent skipped)', e.shortMessage || e.message); }
console.log('phase 4: register every name');
const reg = [{ address: names, abi: NAMES.abi, functionName: 'registerGenerals', label: 'generals' }];
for (let c = 0; c < flat.ids.length; c += 5) reg.push({ address: names, abi: NAMES.abi, functionName: 'registerCountries', args: [c, Math.min(c + 5, flat.ids.length)], label: `country names ${c}` });
for (let s = 0; s < reg.length; s += 12) await batch(me, reg.slice(s, s + 12));

const block = await publicClient.getBlockNumber();
const out = { game, bank, hook, ens: names, resolver, userRegistry: registry, poolManager: POOL_MANAGER, ensName: `${label}.eth`, food: tokens[0], oil: tokens[1], steel: tokens[2], gold: tokens[3], agents, admin: me.account.address, block: Number(P.block ?? block) };
fs.writeFileSync(deploymentsPath, JSON.stringify(out, null, 2));
console.log('done', out);
