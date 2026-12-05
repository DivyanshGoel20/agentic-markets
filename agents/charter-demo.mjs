// Records the Bloxchain charter at work on Sepolia: the AI (GENERAL role) tries two forbidden things
// through its empire's vault and both are refused on-chain. Tx hashes are saved for the website.
import fs from 'node:fs';
import { encodeFunctionData, parseAbi, keccak256, toBytes } from 'viem';
import { sepolia } from 'viem/chains';
import { GuardController, MetaTransactionSigner, TxAction, GuardConfigActionType, GUARD_CONTROLLER_FUNCTION_SELECTORS as GC, GUARD_CONTROLLER_OPERATION_TYPES as GC_OP, guardConfigBatchExecutionParams, encodeAddTargetToWhitelist } from '@bloxchain/sdk';
import { publicClient, wallet, loadDeployment, deploymentsPath } from './lib/chain.mjs';
import { GUARD_DEFS } from './lib/blox.mjs';

const d = loadDeployment();
const p = Number(process.argv[2] || 4); // which general tries (default Yellow, the Opportunist)
const C = ['', 'RED', 'GREEN', 'BLUE', 'YELLOW'][p];
const ai = wallet(process.env[`AGENT_${C}_KEY`]);
const bc = wallet(process.env[`AGENT_${C}_BROADCASTER`]);
const vault = d.vaults[p - 1];

async function attempt(label, handlerSel, opType, execSel, params, target, sendFn) {
  const signer = new MetaTransactionSigner(publicClient, undefined, vault, sepolia);
  const base = new GuardController(publicClient, undefined, vault, sepolia);
  const mp = await base.createMetaTxParams(vault, handlerSel, TxAction.SIGN_META_REQUEST_AND_APPROVE, 3600n, 0n, ai.account.address);
  const unsigned = await signer.createUnsignedMetaTransactionForNew({ requester: ai.account.address, target, value: 0n, gasLimit: 2_000_000n, operationType: opType, executionSelector: execSel, executionParams: params }, mp);
  const signed = await signer.signMetaTransaction(unsigned, ai.account.address, process.env[`AGENT_${C}_KEY`]);
  const gc = new GuardController(publicClient, bc.client, vault, sepolia);
  const res = await sendFn(gc, signed);
  const r = await res.wait().catch((e) => ({ status: 'reverted', transactionHash: res.hash }));
  console.log(`${label}: ${r.status === 'success' ? 'NOT rejected?!' : 'REJECTED on-chain'}  ${res.hash}`);
  return { label, tx: res.hash, rejected: r.status !== 'success' };
}

const out = [];
// 1. smuggle 25 GOLD out of the vault, bypassing the game
const t = encodeFunctionData({ abi: parseAbi(['function transfer(address,uint256)']), functionName: 'transfer', args: [ai.account.address, 25n * 10n ** 18n] });
out.push(await attempt('AI tries to move 25 GOLD out of its vault', GC.REQUEST_AND_APPROVE_EXECUTION_SELECTOR, keccak256(toBytes('ERC20_TRANSFER')), t.slice(0, 10), `0x${t.slice(10)}`, d.gold,
  (gc, s) => gc.requestAndApproveExecution(s, { from: bc.account.address, gas: 6_000_000n, simulationMode: 'warn-only' })));
// 2. rewrite its own rules: whitelist the GOLD token for transfers
const params = guardConfigBatchExecutionParams(publicClient, GUARD_DEFS, [{ actionType: GuardConfigActionType.ADD_TARGET_TO_WHITELIST, data: encodeAddTargetToWhitelist(publicClient, GUARD_DEFS, t.slice(0, 10), d.gold) }]);
out.push(await attempt('AI tries to rewrite its own whitelist', GC.GUARD_CONFIG_BATCH_META_SELECTOR, GC_OP.CONTROLLER_CONFIG_BATCH, GC.GUARD_CONFIG_BATCH_EXECUTE_SELECTOR, params, vault,
  (gc, s) => gc.guardConfigBatchRequestAndApprove(s, { from: bc.account.address, gas: 6_000_000n, simulationMode: 'warn-only' })));
d.charter = { general: p, attempts: out };
fs.writeFileSync(deploymentsPath, JSON.stringify(d, null, 2));
