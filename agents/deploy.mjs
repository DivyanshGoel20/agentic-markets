// Deploys the whole Samrajya stack to Sepolia (samrajya.eth must already be registered).
// Usage: node deploy.mjs
import fs from 'node:fs';
import path from 'node:path';
import { encodeAbiParameters, keccak256, toBytes, encodePacked, getContractAddress, concat, pad, toHex, parseEther, parseAbi, decodeEventLog } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { ROOT, publicClient, wallet, artifact, deploymentsPath, send, deploy, rawSend, gameAbi } from './lib/chain.mjs';
import { toFunctionSelector } from 'viem';

const POOL_MANAGER = '0xE03A1074c86CFeDd5C142C4F04F1a1536e203543';
const CREATE2 = '0x4e59b44847b379578588920cA78FbF26c0B4956C';
const ETH_REGISTRY = '0xD4eBcbBdF463C9c45784603Db0dDD499BC44A8B4';
const FACTORY = '0xDa70306C98E97eCe36F997a21368e53298572991';
const USER_REGISTRY_IMPL = '0x0822d199699f0a9D378617817a1439663234a126';
const U = 10n ** 18n;
const HOOK_FLAGS = (1n << 11n) | (1n << 7n);

const ethRegistryAbi = parseAbi([
  'function getExpiry(uint256) view returns (uint64)',
  'function setSubregistry(uint256,address)',
  'function setResolver(uint256,address)',
]);
const factoryAbi = parseAbi([
  'function deployProxy(address implementation, uint256 salt, bytes data) returns (address)',
  'event ProxyDeployed(address indexed sender, address indexed proxyAddress, uint256 salt, address implementation)',
]);
const userRegistryAbi = parseAbi([
  'function initialize((address account,uint256 roleBitmap)[] grants)',
  'function setParent(address parent, string label)',
]);

const me = wallet(process.env.SEPOLIA_PRIVATE_KEY);
const label = process.env.ENS_LABEL || 'samrajya';
const agents = ['RED', 'GREEN', 'BLUE', 'YELLOW'].map((c) => privateKeyToAccount(process.env[`AGENT_${c}_KEY`]).address);
const flat = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/countries.flat.json')));

const A = {
  Resource: artifact('Resource'),
  Bank: artifact('Bank'),
  GateHook: artifact('GateHook'),
  Router: artifact('Samrajya'),
  Samrajya: { abi: gameAbi() },
  Names: artifact('SamrajyaNames'),
  Resolver: artifact('SamrajyaResolver'),
};
const FACETS = [['Facets', 'SetupFacet'], ['Facets', 'ActionFacet'], ['Facets', 'DiplomacyFacet'], ['Facets', 'ViewFacet'], ['Facets', 'ChronicleFacet']];

async function main() {
  const lh = BigInt(keccak256(toBytes(label)));
  const expiry = await publicClient.readContract({ address: ETH_REGISTRY, abi: ethRegistryAbi, functionName: 'getExpiry', args: [lh] });
  if (Number(expiry) < Date.now() / 1000) throw new Error('register the ENS name first');
  console.log(`deployer ${me.account.address}  name ${label}.eth  expires ${new Date(Number(expiry) * 1000).toISOString()}`);

  console.log('resources');
  const tokens = [];
  for (const [n, s] of [['Samrajya Food', 'FOOD'], ['Samrajya Oil', 'OIL'], ['Samrajya Steel', 'STEEL'], ['Samrajya Gold', 'GOLD']]) {
    tokens.push(await deploy(me, A.Resource, [n, s], s));
  }

  console.log('uniswap v4 bank + gate hook');
  const bank = await deploy(me, A.Bank, [POOL_MANAGER, tokens], 'Bank');
  const init = concat([A.GateHook.bytecode, encodeAbiParameters([{ type: 'address' }, { type: 'address' }], [POOL_MANAGER, bank])]);
  const initHash = keccak256(init);
  let salt, hook;
  for (let i = 0n; ; i++) {
    salt = pad(toHex(i), { size: 32 });
    hook = getContractAddress({ opcode: 'CREATE2', from: CREATE2, salt, bytecodeHash: initHash });
    if ((BigInt(hook) & 0x3fffn) === HOOK_FLAGS) break;
  }
  await rawSend(me, { to: CREATE2, data: concat([salt, init]) }, `GateHook ${hook}`);

  const game = await deploy(me, A.Router, [tokens], 'Samrajya router');
  for (const [file, name] of FACETS) {
    const f = artifact(file, name);
    const addr = await deploy(me, f, [], name);
    const sels = f.abi.filter((x) => x.type === 'function').map((x) => toFunctionSelector(x));
    await send(me, { address: game, abi: A.Router.abi, functionName: 'setFacet', args: [addr, sels] }, `route ${sels.length} fns -> ${name}`);
  }
  for (const t of tokens) {
    for (const op of [game, bank, me.account.address]) {
      await send(me, { address: t, abi: A.Resource.abi, functionName: 'setOperator', args: [op, true] }, `operator ${op.slice(0, 8)} on ${t.slice(0, 8)}`);
    }
  }
  for (let i = 0; i < 4; i++) {
    await send(me, { address: tokens[i], abi: A.Resource.abi, functionName: 'mint', args: [bank, (i === 3 ? 9000n : 3000n) * U] }, `seed bank ${i}`);
  }
  await send(me, { address: bank, abi: A.Bank.abi, functionName: 'initPools', args: [hook, 2000n * U] }, 'initPools');
  await send(me, { address: bank, abi: A.Bank.abi, functionName: 'setGame', args: [game] }, 'bank.setGame');

  console.log('map');
  for (let s = 0; s < flat.tier.length; s += 35) {
    const e = Math.min(s + 35, flat.tier.length);
    await send(me, {
      address: game, abi: A.Samrajya.abi, functionName: 'addCountries',
      args: [flat.tier.slice(s, e), flat.res.slice(s, e), flat.coastal.slice(s, e), flat.mask.slice(s, e).map((m) => BigInt(m))],
    }, `addCountries ${s}-${e}`);
  }
  await send(me, { address: game, abi: A.Samrajya.abi, functionName: 'setPlayers', args: [agents, ['Red', 'Green', 'Blue', 'Yellow']] }, 'setPlayers');

  console.log('ensv2');
  const ens = await deploy(me, A.Names, [game, label], 'SamrajyaNames');
  const resolver = await deploy(me, A.Resolver, [game, ens], 'SamrajyaResolver');
  for (let s = 0; s < flat.ids.length; s += 60) {
    await send(me, { address: ens, abi: A.Names.abi, functionName: 'addCountryLabels', args: [flat.ids.slice(s, s + 60)] }, `labels ${s}`);
  }
  await send(me, { address: ens, abi: A.Names.abi, functionName: 'setGeneralLabels', args: [['red', 'green', 'blue', 'yellow']] }, 'general labels');

  const ops = (1n << 0n) | (1n << 12n) | (1n << 16n); // REGISTRAR | UNREGISTER | RENEW
  const all = ops | (1n << 8n) | (1n << 20n) | (1n << 24n); // + SET_PARENT, SET_SUBREGISTRY, SET_RESOLVER
  const { encodeFunctionData } = await import('viem');
  const initData = encodeFunctionData({ abi: userRegistryAbi, functionName: 'initialize', args: [[{ account: me.account.address, roleBitmap: all | (all << 128n) }, { account: ens, roleBitmap: ops }]] });
  const proxySalt = BigInt(keccak256(encodePacked(['string', 'uint256'], [label, BigInt(Date.now())])));
  const r = await send(me, { address: FACTORY, abi: factoryAbi, functionName: 'deployProxy', args: [USER_REGISTRY_IMPL, proxySalt, initData] }, 'UserRegistry proxy');
  let registry;
  for (const log of r.logs) {
    try {
      const ev = decodeEventLog({ abi: factoryAbi, data: log.data, topics: log.topics });
      if (ev.eventName === 'ProxyDeployed') registry = ev.args.proxyAddress;
    } catch {}
  }
  if (!registry) throw new Error('no ProxyDeployed event');
  console.log('  registry', registry);
  try { await send(me, { address: registry, abi: userRegistryAbi, functionName: 'setParent', args: [ETH_REGISTRY, label] }, 'setParent'); } catch (e) { console.log('  (setParent skipped)', e.shortMessage || e.message); }
  await send(me, { address: ETH_REGISTRY, abi: ethRegistryAbi, functionName: 'setSubregistry', args: [lh, registry] }, 'samrajya.eth -> registry');
  await send(me, { address: ETH_REGISTRY, abi: ethRegistryAbi, functionName: 'setResolver', args: [lh, resolver] }, 'samrajya.eth -> resolver');
  await send(me, { address: ens, abi: A.Names.abi, functionName: 'setRegistry', args: [registry, expiry, resolver] }, 'ens.setRegistry');
  await send(me, { address: ens, abi: A.Names.abi, functionName: 'registerGenerals' }, 'generals');

  let step = 10;
  for (let c = 0; c < flat.ids.length; ) {
    const e = Math.min(c + step, flat.ids.length);
    try {
      await send(me, { address: ens, abi: A.Names.abi, functionName: 'registerCountries', args: [c, e] }, `country names ${c}-${e}`);
      c = e;
    } catch (err) {
      if (step === 1) throw err;
      step = Math.max(1, Math.floor(step / 2));
      console.log(`  retry with batch ${step}: ${err.shortMessage || err.message}`);
    }
  }
  await send(me, { address: game, abi: A.Samrajya.abi, functionName: 'setWiring', args: [bank, ens, '0x0000000000000000000000000000000000000000'] }, 'game.setWiring');

  console.log('fund generals');
  for (const a of agents) {
    const hash = await me.client.sendTransaction({ to: a, value: parseEther('1') });
    await publicClient.waitForTransactionReceipt({ hash });
  }

  const block = await publicClient.getBlockNumber();
  const out = { game, bank, hook, ens, resolver, userRegistry: registry, poolManager: POOL_MANAGER, ensName: `${label}.eth`, food: tokens[0], oil: tokens[1], steel: tokens[2], gold: tokens[3], agents, admin: me.account.address, block: Number(block) };
  fs.mkdirSync(path.dirname(deploymentsPath), { recursive: true });
  fs.writeFileSync(deploymentsPath, JSON.stringify(out, null, 2));
  console.log('done', out);
}

main().catch((e) => { console.error(e); process.exit(1); });
