// Gives every general its own ENSv2 sub-registry so marching armies become names like army12.red.samrajya.eth.
import fs from 'node:fs';
import { keccak256, toBytes, encodePacked, parseAbi, decodeEventLog, encodeFunctionData } from 'viem';
import { wallet, artifact, batch, loadDeployment, deploymentsPath, publicClient } from './lib/chain.mjs';

const d = loadDeployment();
const me = wallet(process.env.SEPOLIA_PRIVATE_KEY);
const FACTORY = '0xda70306c98e97ece36f997a21368e53298572991';
const USER_REGISTRY_IMPL = '0x0822d199699f0a9d378617817a1439663234a126';
const factoryAbi = parseAbi(['function deployProxy(address implementation, uint256 salt, bytes data) returns (address)', 'event ProxyDeployed(address indexed sender, address indexed proxyAddress, uint256 salt, address implementation)']);
const regAbi = parseAbi(['function initialize((address account,uint256 roleBitmap)[] grants)', 'function setParent(address parent, string label)', 'function setSubregistry(uint256 anyId, address registry)']);
const ARMIES = artifact('SamrajyaArmies');
const GENERALS = ['red', 'green', 'blue', 'yellow'];

const armies = process.env.ARMIES || (await batch(me, [{ deploy: ARMIES, args: [d.game, d.ens], label: 'SamrajyaArmies' }]))[0].contractAddress;
const ops = (1n << 0n) | (1n << 12n) | (1n << 16n);
const all = ops | (1n << 8n) | (1n << 20n) | (1n << 24n);
const init = encodeFunctionData({ abi: regAbi, functionName: 'initialize', args: [[{ account: me.account.address, roleBitmap: all | (all << 128n) }, { account: armies, roleBitmap: ops }]] });
const rs = await batch(me, GENERALS.map((g) => ({ address: FACTORY, abi: factoryAbi, functionName: 'deployProxy', args: [USER_REGISTRY_IMPL, BigInt(keccak256(encodePacked(['string', 'uint256'], [g + '.samrajya', BigInt(Date.now())]))), init], label: `${g} registry` })));
const regs = rs.map((r) => { for (const l of r.logs) { try { const ev = decodeEventLog({ abi: factoryAbi, data: l.data, topics: l.topics }); if (ev.eventName === 'ProxyDeployed') return ev.args.proxyAddress; } catch {} } });
console.log('registries', regs);
await batch(me, [
  ...GENERALS.map((g, i) => ({ address: d.userRegistry, abi: regAbi, functionName: 'setSubregistry', args: [BigInt(keccak256(toBytes(g))), regs[i]], label: `${g}.samrajya.eth -> registry` })),
  { address: armies, abi: ARMIES.abi, functionName: 'setRegistries', args: [regs], label: 'armies.setRegistries' },
]);
try { await batch(me, GENERALS.map((g, i) => ({ address: regs[i], abi: regAbi, functionName: 'setParent', args: [d.userRegistry, g], label: `${g} setParent` }))); } catch (e) { console.log('setParent skipped', e.shortMessage || e.message); }
d.armies = armies;
d.generalRegistries = regs;
fs.writeFileSync(deploymentsPath, JSON.stringify(d, null, 2));
console.log('done', armies);
