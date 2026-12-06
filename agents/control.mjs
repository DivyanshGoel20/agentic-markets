// Pause or resume a game on-chain.  Usage: GAME=sepolia node control.mjs pause|resume|status
import { wallet, send, loadDeployment, publicClient, gameAbi } from './lib/chain.mjs';
const d = loadDeployment();
const abi = gameAbi();
const cmd = process.argv[2] || 'status';
if (cmd === 'pause' || cmd === 'resume') {
  await send(wallet(process.env.SEPOLIA_PRIVATE_KEY), { address: d.game, abi, functionName: 'setPaused', args: [cmd === 'pause'] }, cmd);
}
const [paused, round, finished] = await Promise.all(['paused', 'round', 'finished'].map((f) => publicClient.readContract({ address: d.game, abi, functionName: f })));
console.log(`${d.ensName}: round ${round}${finished ? ', finished' : ''}${paused ? ', PAUSED' : ', live'}`);
