// Smoke test: mint a vault, configure it, one allowed + one rejected governed action.
import { encodeFunctionData, parseAbi, keccak256, toBytes } from 'viem';
import { wallet, loadDeployment, gameAbi } from './lib/chain.mjs';
import { mintVault, configureGuard, configureRoles, vaultCall, TURN_OP, grantHandler } from './lib/blox.mjs';
const d = loadDeployment();
const owner = wallet(process.env.SEPOLIA_PRIVATE_KEY);
const bc = wallet(process.env.KEEPER_KEY);
const ai = wallet(process.env.AGENT_RED_KEY);
const vault = process.env.VAULT || (await mintVault(owner, bc.account.address, owner.account.address));
console.log('vault', vault);
if (!process.env.VAULT) {
  await configureGuard(vault, process.env.SEPOLIA_PRIVATE_KEY, owner.account.address, bc, d.game, d.ens);
  await configureRoles(vault, process.env.SEPOLIA_PRIVATE_KEY, owner.account.address, bc, ai.account.address);
}
if (process.env.PATCH) await grantHandler(vault, process.env.SEPOLIA_PRIVATE_KEY, owner.account.address, bc);
const ok = await vaultCall(vault, ai.account.address, process.env.AGENT_RED_KEY, bc, d.game, encodeFunctionData({ abi: gameAbi(), functionName: 'multicall', args: [[]] }), TURN_OP);
console.log('ALLOWED (game multicall):', ok.ok, ok.error || '', ok.hash);
try {
  const bad = await vaultCall(vault, ai.account.address, process.env.AGENT_RED_KEY, bc, d.gold, encodeFunctionData({ abi: parseAbi(['function transfer(address,uint256)']), functionName: 'transfer', args: [ai.account.address, 1n] }), keccak256(toBytes('ERC20_TRANSFER')));
  console.log('REJECTED? ok =', bad.ok, bad.error || '', bad.hash);
} catch (e) { console.log('REJECTED (gold transfer):', (e.shortMessage || e.message).split('\n')[0]); }
