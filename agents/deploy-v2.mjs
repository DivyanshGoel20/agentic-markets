// Full Samrajya deploy (v2): 198 countries, Uniswap v4 bank + gate hook, ENSv2 names/resolver/armies,
// and a Bloxchain vault per empire. samrajya.eth must already be registered to the deployer.
// Usage: node deploy-v2.mjs
import fs from 'node:fs';
import path from 'node:path';
import { keccak256, toBytes, encodePacked, parseAbi, decodeEventLog, encodeFunctionData, encodeAbiParameters, concat, pad, toHex, getContractAddress, toFunctionSelector, parseEther } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { ROOT, publicClient, wallet, artifact, deploymentsPath, batch, gameAbi } from './lib/chain.mjs';
import { mintVault, configureGuard, configureRoles } from './lib/blox.mjs';

const POOL_MANAGER = '0xE03A1074c86CFeDd5C142C4F04F1a1536e203543';
const CREATE2 = '0x4e59b44847b379578588920cA78FbF26c0B4956C';
const ETH_REGISTRY = '0xd4ebcbbdf463c9c45784603db0ddd499bc44a8b4';
const FACTORY = '0xda70306c98e97ece36f997a21368e53298572991';
const USER_REGISTRY_IMPL = '0x0822d199699f0a9d378617817a1439663234a126';
const U = 10n ** 18n;
const HOOK_FLAGS = (1n << 11n) | (1n << 7n);
const ethRegistryAbi = parseAbi(['function getExpiry(uint256) view returns (uint64)', 'function setSubregistry(uint256,address)', 'function setResolver(uint256,address)']);
const factoryAbi = parseAbi(['function deployProxy(address implementation, uint256 salt, bytes data) returns (address)', 'event ProxyDeployed(address indexed sender, address indexed proxyAddress, uint256 salt, address implementation)']);
const regAbi = parseAbi(['function initialize((address account,uint256 roleBitmap)[] grants)', 'function setParent(address parent, string label)', 'function setSubregistry(uint256 anyId, address registry)']);

const me = wallet(process.env.SEPOLIA_PRIVATE_KEY);
const ME = me.account.address;
// a war lives at <WAR>.samrajya.eth (e.g. WAR=war4), registered in samrajya.eth's root registry
const label = process.env.WAR || process.env.ENS_LABEL;
if (!label) throw new Error('set WAR=war4 (the subname of samrajya.eth for this war)');
const ROOT_REG = JSON.parse(fs.readFileSync(path.join(ROOT, 'contracts/deployments/sepolia.json'))).rootRegistry;
const COLORS = ['RED', 'GREEN', 'BLUE', 'YELLOW'];
const aiKeys = COLORS.map((c) => process.env[`AGENT_${c}_KEY`]);
const ais = aiKeys.map((k) => privateKeyToAccount(k).address);
const bcs = COLORS.map((c) => wallet(process.env[`AGENT_${c}_BROADCASTER`]));
const flat = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/countries.flat.json')));
const A = {
  Resource: artifact('Resource'), Bank: artifact('Bank'), GateHook: artifact('GateHook'), Router: artifact('Samrajya'),
  Names: artifact('SamrajyaNames'), Resolver: artifact('SamrajyaResolver'), Armies: artifact('SamrajyaArmies'),
};
const FACETS = ['SetupFacet', 'ActionFacet', 'DiplomacyFacet', 'ViewFacet', 'ChronicleFacet'].map((n) => [n, artifact('Facets', n)]);
const GAME = { abi: gameAbi() };
const lh = BigInt(keccak256(toBytes('samrajya')));
const rootRegAbi = parseAbi([
  'function register(string label, address owner, address registry, address resolver, uint256 roleBitmap, uint64 expiry) returns (uint256)',
  'function ownerOf(uint256 tokenId) view returns (address)',
  'function setSubregistry(uint256 anyId, address registry)',
  'function setResolver(uint256 anyId, address resolver)',
]);
const proxyOf = (r) => { for (const l of r.logs) { try { const ev = decodeEventLog({ abi: factoryAbi, data: l.data, topics: l.topics }); if (ev.eventName === 'ProxyDeployed') return ev.args.proxyAddress; } catch {} } };
const ensOps = (1n << 0n) | (1n << 12n) | (1n << 16n);
const ensAll = ensOps | (1n << 8n) | (1n << 20n) | (1n << 24n);
const regInit = (registrar) => encodeFunctionData({ abi: regAbi, functionName: 'initialize', args: [[{ account: ME, roleBitmap: ensAll | (ensAll << 128n) }, { account: registrar, roleBitmap: ensOps }]] });
const salt = (s) => BigInt(keccak256(encodePacked(['string', 'uint256'], [s, BigInt(Date.now())])));

const expiry = await publicClient.readContract({ address: ETH_REGISTRY, abi: ethRegistryAbi, functionName: 'getExpiry', args: [lh] });
if (Number(expiry) < Date.now() / 1000) throw new Error('samrajya.eth has expired');
const startBlock = await publicClient.getBlockNumber();

console.log('1. tokens + facets');
const r1 = await batch(me, [
  ...[['Samrajya Food', 'FOOD'], ['Samrajya Oil', 'OIL'], ['Samrajya Steel', 'STEEL'], ['Samrajya Gold', 'GOLD']].map(([n, s]) => ({ deploy: A.Resource, args: [n, s], label: s })),
  ...FACETS.map(([n, f]) => ({ deploy: f, label: n })),
  ...bcs.map((b, i) => ({ to: b.account.address, value: parseEther('2'), label: `fund broadcaster ${COLORS[i]}` })),
]);
const tokens = r1.slice(0, 4).map((r) => r.contractAddress);
const facets = r1.slice(4, 9).map((r) => r.contractAddress);

console.log('2. bank + router');
const r2 = await batch(me, [{ deploy: A.Bank, args: [POOL_MANAGER, tokens], label: 'Bank' }, { deploy: A.Router, args: [tokens], label: 'Samrajya router' }]);
const [bank, game] = r2.map((r) => r.contractAddress);

console.log('3. hook, routes, operators, liquidity, map, names');
const init = concat([A.GateHook.bytecode, encodeAbiParameters([{ type: 'address' }, { type: 'address' }], [POOL_MANAGER, bank])]);
const ih = keccak256(init);
let hsalt, hook;
for (let i = 0n; ; i++) { hsalt = pad(toHex(i), { size: 32 }); hook = getContractAddress({ opcode: 'CREATE2', from: CREATE2, salt: hsalt, bytecodeHash: ih }); if ((BigInt(hook) & 0x3fffn) === HOOK_FLAGS) break; }
const mapTx = [];
for (let s = 0; s < flat.tier.length; s += 50) {
  const e = Math.min(s + 50, flat.tier.length);
  mapTx.push({ address: game, abi: GAME.abi, functionName: 'addCountries', args: [flat.tier.slice(s, e), flat.res.slice(s, e), flat.coastal.slice(s, e), flat.mask.slice(s, e).map(BigInt), flat.lat.slice(s, e), flat.lon.slice(s, e)], label: `countries ${s}-${e}` });
}
const r3 = await batch(me, [
  { to: CREATE2, data: concat([hsalt, init]), label: `GateHook ${hook}` },
  ...FACETS.map(([n, f], i) => ({ address: game, abi: A.Router.abi, functionName: 'setFacet', args: [facets[i], f.abi.filter((x) => x.type === 'function').map((x) => toFunctionSelector(x))], label: `route ${n}` })),
  ...tokens.flatMap((t) => [game, bank, ME].map((op) => ({ address: t, abi: A.Resource.abi, functionName: 'setOperator', args: [op, true], label: `operator ${op.slice(0, 6)} ${t.slice(0, 6)}` }))),
  { address: bank, abi: A.Bank.abi, functionName: 'setGame', args: [game], label: 'bank.setGame' },
  { deploy: A.Names, args: [game, label], label: 'SamrajyaNames' },
]);
const names = r3[r3.length - 1].contractAddress;

console.log('4. seed pools, map, resolver, armies, registries');
const r4 = await batch(me, [
  ...tokens.map((t, i) => ({ address: t, abi: A.Resource.abi, functionName: 'mint', args: [bank, (i === 3 ? 9000n : 3000n) * U], label: `seed bank ${i}` })),
  ...mapTx,
  { address: names, abi: A.Names.abi, functionName: 'addCountryLabels', args: [flat.ids.slice(0, 100)], label: 'labels 0' },
  { address: names, abi: A.Names.abi, functionName: 'addCountryLabels', args: [flat.ids.slice(100)], label: 'labels 100' },
  { address: names, abi: A.Names.abi, functionName: 'setGeneralLabels', args: [['red', 'green', 'blue', 'yellow']], label: 'general labels' },
  { deploy: A.Resolver, args: [game, names], label: 'SamrajyaResolver' },
  { deploy: A.Armies, args: [game, names], label: 'SamrajyaArmies' },
  { address: FACTORY, abi: factoryAbi, functionName: 'deployProxy', args: [USER_REGISTRY_IMPL, salt('samrajya'), regInit(names)], label: 'samrajya registry' },
]);
const resolver = r4[r4.length - 3].contractAddress;
const armies = r4[r4.length - 2].contractAddress;
const registry = proxyOf(r4[r4.length - 1]);
console.log('   registry', registry);

console.log('5. pools live, wire samrajya.eth, general registries');
const warId = BigInt(keccak256(toBytes(label)));
let existingWarOwner = null;
try { existingWarOwner = await publicClient.readContract({ address: ROOT_REG, abi: rootRegAbi, functionName: 'ownerOf', args: [warId] }); } catch {}
const wireWarTx = existingWarOwner && existingWarOwner.toLowerCase() === ME.toLowerCase()
  ? [
      { address: ROOT_REG, abi: rootRegAbi, functionName: 'setSubregistry', args: [warId, registry], label: `${label}.samrajya.eth subregistry` },
      { address: ROOT_REG, abi: rootRegAbi, functionName: 'setResolver', args: [warId, resolver], label: `${label}.samrajya.eth resolver` },
    ]
  : [{ address: ROOT_REG, abi: rootRegAbi, functionName: 'register', args: [label, ME, registry, resolver, ensAll | (ensAll << 128n), expiry], label: `${label}.samrajya.eth` }];

const r5 = await batch(me, [
  { address: bank, abi: A.Bank.abi, functionName: 'initPools', args: [hook, 2000n * U], label: 'initPools (Uniswap v4)' },
  ...wireWarTx,
  { address: names, abi: A.Names.abi, functionName: 'setRegistry', args: [registry, expiry, resolver], label: 'names.setRegistry' },
  ...COLORS.map((c) => ({ address: FACTORY, abi: factoryAbi, functionName: 'deployProxy', args: [USER_REGISTRY_IMPL, salt(c), regInit(armies)], label: `${c.toLowerCase()} registry` })),
]);
const genRegs = r5.slice(-4).map(proxyOf);

console.log('6. Bloxchain vaults (one per empire)');
const vaults = [];
for (let i = 0; i < 4; i++) {
  const v = await mintVault(me, bcs[i].account.address, ME);
  console.log(`   ${COLORS[i]} vault ${v}`);
  await configureGuard(v, process.env.SEPOLIA_PRIVATE_KEY, ME, bcs[i], game, names);
  await configureRoles(v, process.env.SEPOLIA_PRIVATE_KEY, ME, bcs[i], ais[i]);
  vaults.push(v);
}

console.log('7. players, holders, wiring, names');
await batch(me, [
  { address: game, abi: GAME.abi, functionName: 'setPlayers', args: [vaults, ['Red', 'Green', 'Blue', 'Yellow']], label: 'setPlayers (vaults)' },
  { address: names, abi: A.Names.abi, functionName: 'setHolders', args: [vaults, ais], label: 'name holders' },
  { address: game, abi: GAME.abi, functionName: 'setWiring', args: [bank, names, '0x0000000000000000000000000000000000000000'], label: 'game.setWiring' },
]);
await batch(me, [{ address: names, abi: A.Names.abi, functionName: 'registerGenerals', label: 'general names' }]);
await batch(me, [
  ...COLORS.map((c, i) => ({ address: registry, abi: regAbi, functionName: 'setSubregistry', args: [BigInt(keccak256(toBytes(c.toLowerCase()))), genRegs[i]], label: `${c.toLowerCase()}.${label}.samrajya.eth -> registry` })),
  { address: armies, abi: A.Armies.abi, functionName: 'setRegistries', args: [genRegs], label: 'armies.setRegistries' },
]);
const reg = [];
for (let c = 0; c < flat.ids.length; c += 20) reg.push({ address: names, abi: A.Names.abi, functionName: 'registerCountries', args: [c, Math.min(c + 20, flat.ids.length)], label: `country names ${c}` });
await batch(me, reg);
try { await batch(me, [{ address: registry, abi: regAbi, functionName: 'setParent', args: [ROOT_REG, label], label: 'setParent' }, ...COLORS.map((c, i) => ({ address: genRegs[i], abi: regAbi, functionName: 'setParent', args: [registry, c.toLowerCase()], label: `${c.toLowerCase()} setParent` }))]); } catch (e) { console.log('   setParent skipped', e.shortMessage || e.message); }

console.log('8. ENS names for the Uniswap v4 pools');
const MR = artifact('MarketResolver');
const [mr] = await batch(me, [{ deploy: MR, args: [bank], label: 'MarketResolver' }]);
const regRegAbi = parseAbi(['function register(string label, address owner, address registry, address resolver, uint256 roleBitmap, uint64 expiry) returns (uint256)']);
await batch(me, ['food', 'oil', 'steel'].map((m) => ({ address: registry, abi: regRegAbi, functionName: 'register', args: [`${m}-market`, ME, '0x0000000000000000000000000000000000000000', mr.contractAddress, 0n, expiry], label: `${m}-market.${label}.samrajya.eth` })));
const pools = [];
for (let i = 0; i < 3; i++) pools.push({ name: `${['food', 'oil', 'steel'][i]}-market.${label}.samrajya.eth`, poolId: await publicClient.readContract({ address: mr.contractAddress, abi: MR.abi, functionName: 'text', args: [i, 'poolId'] }) });

const out = { version: 2, marketResolver: mr.contractAddress, pools, title: process.env.GAME_TITLE || label, game, bank, hook, ens: names, resolver, armies, userRegistry: registry, generalRegistries: genRegs, poolManager: POOL_MANAGER, ensName: `${label}.samrajya.eth`, ensRoot: 'samrajya.eth', rootRegistry: ROOT_REG, food: tokens[0], oil: tokens[1], steel: tokens[2], gold: tokens[3], vaults, agents: vaults, generals: ais, broadcasters: bcs.map((b) => b.account.address), admin: ME, block: Number(startBlock) };
fs.writeFileSync(deploymentsPath, JSON.stringify(out, null, 2));
console.log('done', out);
