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

const names = '0xf2f09418c6ab6caa906e62c3d7a7b6c3a3d1a7b5';
const resolver = '0x41ff8aea26bef087c9d4ca0442a3a9b0db763074';
const registry = '0x8B5F49900bF8A1e91C13D104F05f9A93d507A534';
const bal = await Promise.all(agents.map((a) => publicClient.getBalance({ address: a })));
const fund = agents.map((a, i) => ({ to: a, value: parseEther('1'), label: `fund general ${i + 1}` })).filter((_, i) => bal[i] < parseEther('0.5'));
if (fund.length) await batch(me, fund);
try { await batch(me, [{ address: registry, abi: userRegistryAbi, functionName: 'setParent', args: [ETH_REGISTRY, label], label: 'setParent' }]); } catch (e) { console.log('  (setParent skipped)', e.shortMessage || e.message); }
console.log('phase 4: register every name');
const reg = [{ address: names, abi: NAMES.abi, functionName: 'registerGenerals', label: 'generals' }];
for (let c = 0; c < flat.ids.length; c += 5) reg.push({ address: names, abi: NAMES.abi, functionName: 'registerCountries', args: [c, Math.min(c + 5, flat.ids.length)], label: `country names ${c}` });
for (let s = 0; s < reg.length; s += 12) await batch(me, reg.slice(s, s + 12));

const block = await publicClient.getBlockNumber();
const out = { game, bank, hook, ens: names, resolver, userRegistry: registry, poolManager: POOL_MANAGER, ensName: `${label}.eth`, food: tokens[0], oil: tokens[1], steel: tokens[2], gold: tokens[3], agents, admin: me.account.address, block: Number(P.block ?? block) };
fs.writeFileSync(deploymentsPath, JSON.stringify(out, null, 2));
console.log('done', out);
