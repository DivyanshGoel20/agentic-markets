// Gives each war's three Uniswap v4 pools an ENS name: food-market / oil-market / steel-market.<war>.samrajya.eth
import fs from 'node:fs';
import path from 'node:path';
import { parseAbi, keccak256, toBytes } from 'viem';
import { ROOT, publicClient, wallet, artifact, batch } from './lib/chain.mjs';
const me = wallet(process.env.SEPOLIA_PRIVATE_KEY);
const regAbi = parseAbi(['function register(string label, address owner, address registry, address resolver, uint256 roleBitmap, uint64 expiry) returns (uint256)']);
const ethAbi = parseAbi(['function getExpiry(uint256) view returns (uint64)']);
const expiry = await publicClient.readContract({ address: '0xd4ebcbbdf463c9c45784603db0ddd499bc44a8b4', abi: ethAbi, functionName: 'getExpiry', args: [BigInt(keccak256(toBytes('samrajya')))] });
const MR = artifact('MarketResolver');
for (const file of ['sepolia', 'samrajya2', 'samrajya3']) {
  const p = path.join(ROOT, 'contracts/deployments', `${file}.json`);
  const d = JSON.parse(fs.readFileSync(p));
  const [r] = await batch(me, [{ deploy: MR, args: [d.bank], label: `MarketResolver for ${d.ensName}` }]);
  const resolver = r.contractAddress;
  await batch(me, ['food', 'oil', 'steel'].map((m) => ({ address: d.userRegistry, abi: regAbi, functionName: 'register', args: [`${m}-market`, me.account.address, '0x0000000000000000000000000000000000000000', resolver, 0n, expiry], label: `${m}-market.${d.ensName}` })));
  const pools = [];
  for (let i = 0; i < 3; i++) pools.push({ name: `${['food', 'oil', 'steel'][i]}-market.${d.ensName}`, poolId: await publicClient.readContract({ address: resolver, abi: MR.abi, functionName: 'text', args: [i, 'poolId'] }) });
  d.marketResolver = resolver;
  d.pools = pools;
  fs.writeFileSync(p, JSON.stringify(d, null, 2));
  console.log(pools);
}
