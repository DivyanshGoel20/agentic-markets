// Finishes step 7 of deploy-v2 in the right order (general names before their army registries).
import fs from 'node:fs';
import path from 'node:path';
import { parseAbi, keccak256, toBytes } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { ROOT, publicClient, wallet, artifact, deploymentsPath, batch, gameAbi } from './lib/chain.mjs';

const me = wallet(process.env.SEPOLIA_PRIVATE_KEY);
const ME = me.account.address;
const A = { Names: artifact('SamrajyaNames'), Armies: artifact('SamrajyaArmies') };
const GAME = { abi: gameAbi() };
const regAbi = parseAbi(['function setParent(address parent, string label)', 'function setSubregistry(uint256 anyId, address registry)']);
const factoryEv = parseAbi(['event ProxyDeployed(address indexed sender, address indexed proxyAddress, uint256 salt, address implementation)']);
const COLORS = ['red', 'green', 'blue', 'yellow'];
const X = {
  tokens: ['0xa3b1fecb9a7088cb796856ba9908de8a79cd6315', '0x06417d2cc7f6aab6505964ce7ef96b2e856760b2', '0x0bb7105093d35f2edc6e0d1987f19ad3f4bb7c22', '0xdcbef12a611edbb039993d49f996dc4ca27c5d0d'],
  bank: '0x3ebe71574fa39bb90fce475f6ce05777e89d5ade', game: '0xcda23d27f01996afec2d841beb759b92f779d107', hook: '0xAf52925188cb03Df129D4D5759e1E22e9038C880',
  names: '0xb55a4b5de331e17d199e890ce1b846fe86e2da7b', resolver: '0x32302744a01bbf11f241b3b57efae3ea7db63ab7', armies: '0x743eac2b8a60790d396b75cc29372ed7a246761a',
  registry: '0x4AF8036279990f18f9C6cC66E1BB877a6E6A1e49',
  vaults: ['0x1Ca8816a1f4c7Be63b0C0e02DbaAc6F590D8A04d', '0x273B8bF981976DB36EA95F5c547024031b5513Cc', '0x6495A36e07F58FE89CF9523f8800e724081Ecec7', '0x63F219Ba9037CEb06b2fAc6d984046e36dbf9e1B'],
};
const ais = ['RED', 'GREEN', 'BLUE', 'YELLOW'].map((c) => privateKeyToAccount(process.env[`AGENT_${c}_KEY`]).address);
const bcs = ['RED', 'GREEN', 'BLUE', 'YELLOW'].map((c) => privateKeyToAccount(process.env[`AGENT_${c}_BROADCASTER`]).address);
const flat = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/countries.flat.json')));

// the four general registries: the proxies deployed after the samrajya registry
const head = await publicClient.getBlockNumber();
const logs = await publicClient.getLogs({ address: '0xda70306c98e97ece36f997a21368e53298572991', event: factoryEv[0], args: { sender: ME }, fromBlock: head - 3000n, toBlock: head });
const proxies = logs.map((l) => l.args.proxyAddress);
const idx = proxies.findIndex((p) => p.toLowerCase() === X.registry.toLowerCase());
const genRegs = proxies.slice(idx + 1, idx + 5);
console.log('general registries', genRegs);

const agent1 = await publicClient.readContract({ address: X.game, abi: GAME.abi, functionName: 'agents', args: [1n] });
const steps = [];
if (agent1.toLowerCase() !== X.vaults[0].toLowerCase()) steps.push({ address: X.game, abi: GAME.abi, functionName: 'setPlayers', args: [X.vaults, ['Red', 'Green', 'Blue', 'Yellow']], label: 'setPlayers (vaults)' });
const h1 = await publicClient.readContract({ address: X.names, abi: A.Names.abi, functionName: 'holderFor', args: [X.vaults[0]] });
if (h1.toLowerCase() !== ais[0].toLowerCase()) steps.push({ address: X.names, abi: A.Names.abi, functionName: 'setHolders', args: [X.vaults, ais], label: 'name holders' });
const bank = await publicClient.readContract({ address: X.game, abi: GAME.abi, functionName: 'bank' });
if (bank.toLowerCase() !== X.bank.toLowerCase()) steps.push({ address: X.game, abi: GAME.abi, functionName: 'setWiring', args: [X.bank, X.names, '0x0000000000000000000000000000000000000000'], label: 'game.setWiring' });
if (steps.length) await batch(me, steps);
await batch(me, [{ address: X.names, abi: A.Names.abi, functionName: 'registerGenerals', label: 'general names' }]);
await batch(me, [
  ...COLORS.map((c, i) => ({ address: X.registry, abi: regAbi, functionName: 'setSubregistry', args: [BigInt(keccak256(toBytes(c))), genRegs[i]], label: `${c}.samrajya.eth -> registry` })),
  { address: X.armies, abi: A.Armies.abi, functionName: 'setRegistries', args: [genRegs], label: 'armies.setRegistries' },
]);
const reg = [];
for (let c = 0; c < flat.ids.length; c += 20) reg.push({ address: X.names, abi: A.Names.abi, functionName: 'registerCountries', args: [c, Math.min(c + 20, flat.ids.length)], label: `country names ${c}` });
await batch(me, reg);
try { await batch(me, [{ address: X.registry, abi: regAbi, functionName: 'setParent', args: ['0xd4ebcbbdf463c9c45784603db0ddd499bc44a8b4', 'samrajya'], label: 'setParent' }, ...COLORS.map((c, i) => ({ address: genRegs[i], abi: regAbi, functionName: 'setParent', args: [X.registry, c], label: `${c} setParent` }))]); } catch (e) { console.log('setParent skipped', e.shortMessage || e.message); }

const out = { version: 2, game: X.game, bank: X.bank, hook: X.hook, ens: X.names, resolver: X.resolver, armies: X.armies, userRegistry: X.registry, generalRegistries: genRegs, poolManager: '0xE03A1074c86CFeDd5C142C4F04F1a1536e203543', ensName: 'samrajya.eth', food: X.tokens[0], oil: X.tokens[1], steel: X.tokens[2], gold: X.tokens[3], vaults: X.vaults, agents: X.vaults, generals: ais, broadcasters: bcs, admin: ME, block: Number(head - 2500n) };
fs.writeFileSync(deploymentsPath, JSON.stringify(out, null, 2));
console.log('done');
