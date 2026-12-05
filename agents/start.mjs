// Starts a game and hands the starting countries' ENS names to the generals.
// Usage: node start.mjs [maxRounds=30]
import { keccak256, toHex } from 'viem';
import { publicClient, wallet, send } from './lib/chain.mjs';
import { dep, GAME, ENS, COUNTRIES, PLAYERS } from './lib/world.mjs';

const d = dep();
const me = wallet(process.env.SEPOLIA_PRIVATE_KEY);
const rounds = Number(process.argv[2] ?? 30);

const started = await publicClient.readContract({ address: d.game, abi: GAME.abi, functionName: 'started' });
if (!started) {
  await send(me, { address: d.game, abi: GAME.abi, functionName: 'start', args: [rounds, BigInt(keccak256(toHex(Date.now())))] }, `start (${rounds || 'unlimited'} rounds)`);
}
const board = await publicClient.readContract({ address: d.game, abi: GAME.abi, functionName: 'board' });
const owned = board.map((c, i) => [c.owner, i]).filter(([o]) => o > 0);
for (const [o, i] of owned) console.log(`  ${PLAYERS[o].padEnd(6)} ${COUNTRIES[i].name}`);
const ids = owned.map(([, i]) => i);
for (let s = 0; s < ids.length; s += 4) {
  await send(me, { address: d.ens, abi: ENS.abi, functionName: 'sync', args: [ids.slice(s, s + 4)] }, `ENS names ${ids.slice(s, s + 4).map((i) => COUNTRIES[i].id).join(', ')}`);
}
const order = await publicClient.readContract({ address: d.game, abi: GAME.abi, functionName: 'order' });
console.log('turn order:', order.map((p) => PLAYERS[p]).join(' → '));
