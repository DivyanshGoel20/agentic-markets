// Re-roots the wars under samrajya.eth: samrajya.eth -> root registry -> war1 / war2 / war3 -> each war's registry.
// After this: india.war1.samrajya.eth, red.war2.samrajya.eth, army3.red.war3.samrajya.eth.
import fs from 'node:fs';
import path from 'node:path';
import { keccak256, toBytes, encodePacked, parseAbi, decodeEventLog, encodeFunctionData } from 'viem';
import { ROOT, publicClient, wallet, batch } from './lib/chain.mjs';

const ETH_REGISTRY = '0xd4ebcbbdf463c9c45784603db0ddd499bc44a8b4';
const FACTORY = '0xda70306c98e97ece36f997a21368e53298572991';
const USER_REGISTRY_IMPL = '0x0822d199699f0a9d378617817a1439663234a126';
const ethAbi = parseAbi(['function getExpiry(uint256) view returns (uint64)', 'function setSubregistry(uint256,address)', 'function setResolver(uint256,address)']);
const factoryAbi = parseAbi(['function deployProxy(address implementation, uint256 salt, bytes data) returns (address)', 'event ProxyDeployed(address indexed sender, address indexed proxyAddress, uint256 salt, address implementation)']);
const regAbi = parseAbi(['function initialize((address account,uint256 roleBitmap)[] grants)', 'function setParent(address parent, string label)', 'function register(string label, address owner, address registry, address resolver, uint256 roleBitmap, uint64 expiry) returns (uint256)', 'function getSubregistry(string label) view returns (address)']);
const me = wallet(process.env.SEPOLIA_PRIVATE_KEY);
const ME = me.account.address;
const all = (1n << 0n) | (1n << 8n) | (1n << 12n) | (1n << 16n) | (1n << 20n) | (1n << 24n);
const WARS = [['sepolia', 'war1'], ['samrajya2', 'war2'], ['samrajya3', 'war3']];
const lh = (s) => BigInt(keccak256(toBytes(s)));
const expiry = await publicClient.readContract({ address: ETH_REGISTRY, abi: ethAbi, functionName: 'getExpiry', args: [lh('samrajya')] });

const init = encodeFunctionData({ abi: regAbi, functionName: 'initialize', args: [[{ account: ME, roleBitmap: all | (all << 128n) }]] });
const [r] = await batch(me, [{ address: FACTORY, abi: factoryAbi, functionName: 'deployProxy', args: [USER_REGISTRY_IMPL, BigInt(keccak256(encodePacked(['string', 'uint256'], ['samrajya-root', BigInt(Date.now())]))), init], label: 'samrajya.eth root registry' }]);
let rootReg;
for (const l of r.logs) { try { const ev = decodeEventLog({ abi: factoryAbi, data: l.data, topics: l.topics }); if (ev.eventName === 'ProxyDeployed') rootReg = ev.args.proxyAddress; } catch {} }
console.log('root registry', rootReg);

const deps = WARS.map(([file, label]) => [file, label, JSON.parse(fs.readFileSync(path.join(ROOT, 'contracts/deployments', `${file}.json`)))]);
await batch(me, deps.map(([, label, d]) => ({ address: rootReg, abi: regAbi, functionName: 'register', args: [label, ME, d.userRegistry, d.resolver, all | (all << 128n), expiry], label: `${label}.samrajya.eth` })));
await batch(me, [
  { address: ETH_REGISTRY, abi: ethAbi, functionName: 'setSubregistry', args: [lh('samrajya'), rootReg], label: 'samrajya.eth -> root registry' },
  { address: ETH_REGISTRY, abi: ethAbi, functionName: 'setSubregistry', args: [lh('samrajya2'), '0x0000000000000000000000000000000000000000'], label: 'retire samrajya2.eth' },
  { address: ETH_REGISTRY, abi: ethAbi, functionName: 'setSubregistry', args: [lh('samrajya3'), '0x0000000000000000000000000000000000000000'], label: 'retire samrajya3.eth' },
  ...deps.map(([, label, d]) => ({ address: d.userRegistry, abi: regAbi, functionName: 'setParent', args: [rootReg, label], label: `${label} registry parent` })),
]);
for (const [file, label, d] of deps) {
  d.ensName = `${label}.samrajya.eth`;
  d.ensRoot = 'samrajya.eth';
  d.rootRegistry = rootReg;
  fs.writeFileSync(path.join(ROOT, 'contracts/deployments', `${file}.json`), JSON.stringify(d, null, 2));
}
console.log('done');
