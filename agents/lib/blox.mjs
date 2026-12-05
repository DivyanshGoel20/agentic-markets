// Bloxchain vaults: every empire plays from a BasicAccount (official BasicFactory mint on Sepolia).
// Roles: OWNER = the human commander (deployer key), BROADCASTER = a per-general key that pays gas,
// GENERAL (custom role) = the AI's signing key. The AI may only sign the game's turn call
// (multicall on the Samrajya router) and its ENS orders (setRecord on SamrajyaNames). Everything else
// — moving tokens out, changing whitelists or roles — is refused by the vault.
import { createRequire } from 'node:module';
import { keccak256, toBytes, toFunctionSelector } from 'viem';
import { sepolia } from 'viem/chains';
import {
  BasicFactory, GuardController, RuntimeRBAC, MetaTransactionSigner, EngineBlox, TxAction,
  GuardConfigActionType, RoleConfigActionType, GUARD_CONTROLLER_FUNCTION_SELECTORS as GC,
  GUARD_CONTROLLER_OPERATION_TYPES as GC_OP, RUNTIME_RBAC_FUNCTION_SELECTORS as RB, RUNTIME_RBAC_OPERATION_TYPES as RB_OP,
  resolveOfficialNetwork, getOfficialBasicMint, guardConfigBatchExecutionParams, roleConfigBatchExecutionParams,
  encodeRegisterFunction, encodeAddTargetToWhitelist, encodeCreateRole, encodeAddWallet, encodeAddFunctionToRole,
  createBitmapFromActions, getBitValue, readInnerOutcomes,
} from '@bloxchain/sdk';
import { publicClient } from './chain.mjs';

const require = createRequire(import.meta.url);
const official = require('@bloxchain/contracts/official-deployed-addresses.json');
export const NETWORK = resolveOfficialNetwork(official, 11155111);
const addr = (name) => NETWORK.contracts?.[name]?.address ?? official.catalog.contracts[name].address;
export const GUARD_DEFS = addr('GuardControllerDefinitions');
export const RBAC_DEFS = addr('RuntimeRBACDefinitions');

export const TURN_SIG = 'multicall(bytes[])';
export const ORDERS_SIG = 'setRecord(string,string,string)';
export const TURN_SEL = toFunctionSelector(TURN_SIG);
export const ORDERS_SEL = toFunctionSelector(ORDERS_SIG);
export const TURN_OP = keccak256(toBytes('SAMRAJYA_TURN'));
export const ORDERS_OP = keccak256(toBytes('SAMRAJYA_ORDERS'));
export const GENERAL_ROLE = 'SAMRAJYA_GENERAL';
export const GENERAL_ROLE_HASH = keccak256(toBytes(GENERAL_ROLE));
const BIG = 60_000_000n;

/** Mint a BasicAccount owned by `owner` (must be the sender). */
export async function mintVault(owner, broadcaster, recovery) {
  const { factory } = getOfficialBasicMint(NETWORK);
  const f = new BasicFactory(publicClient, owner.client, factory, sepolia, 100_000_000n);
  const res = await f.cloneBlox({ initialOwner: owner.account.address, broadcaster, recovery, timeLockPeriodSec: 86_400n }, { from: owner.account.address });
  const receipt = await res.wait();
  const vault = f.cloneAddressFromReceipt(receipt);
  if (!vault) throw new Error('no BloxCloned event');
  return vault;
}

async function signAs(vault, signerAcct, privateKey, handlerSelector, operationType, executionSelector, executionParams, target, gasLimit) {
  const signer = new MetaTransactionSigner(publicClient, undefined, vault, sepolia);
  const base = new GuardController(publicClient, undefined, vault, sepolia);
  const params = await base.createMetaTxParams(vault, handlerSelector, TxAction.SIGN_META_REQUEST_AND_APPROVE, 3600n, 0n, signerAcct);
  const unsigned = await signer.createUnsignedMetaTransactionForNew(
    { requester: signerAcct, target, value: 0n, gasLimit, operationType, executionSelector, executionParams },
    params,
  );
  return signer.signMetaTransaction(unsigned, signerAcct, privateKey);
}

async function finish(result, label) {
  const receipt = await result.wait();
  const outcomes = readInnerOutcomes(receipt, { address: receipt.to });
  const bad = outcomes.find((o) => o.statusName !== 'COMPLETED');
  if (receipt.status !== 'success' || bad) throw new Error(`${label} failed: ${bad?.statusName ?? receipt.status} ${receipt.transactionHash}`);
  console.log(`  ✓ ${label}  gas ${receipt.gasUsed}`);
  return { receipt, outcomes };
}

/** Owner-signed guard batch: register our two functions and whitelist their targets. */
export async function configureGuard(vault, ownerPk, ownerAddr, broadcaster, gameAddr, namesAddr) {
  const actions = [
    { actionType: GuardConfigActionType.REGISTER_FUNCTION, data: encodeRegisterFunction(publicClient, GUARD_DEFS, TURN_SIG, 'SAMRAJYA_TURN', [TxAction.SIGN_META_REQUEST_AND_APPROVE, TxAction.EXECUTE_META_REQUEST_AND_APPROVE]) },
    { actionType: GuardConfigActionType.REGISTER_FUNCTION, data: encodeRegisterFunction(publicClient, GUARD_DEFS, ORDERS_SIG, 'SAMRAJYA_ORDERS', [TxAction.SIGN_META_REQUEST_AND_APPROVE, TxAction.EXECUTE_META_REQUEST_AND_APPROVE]) },
    { actionType: GuardConfigActionType.ADD_TARGET_TO_WHITELIST, data: encodeAddTargetToWhitelist(publicClient, GUARD_DEFS, TURN_SEL, gameAddr) },
    { actionType: GuardConfigActionType.ADD_TARGET_TO_WHITELIST, data: encodeAddTargetToWhitelist(publicClient, GUARD_DEFS, ORDERS_SEL, namesAddr) },
  ];
  const params = guardConfigBatchExecutionParams(publicClient, GUARD_DEFS, actions);
  const signed = await signAs(vault, ownerAddr, ownerPk, GC.GUARD_CONFIG_BATCH_META_SELECTOR, GC_OP.CONTROLLER_CONFIG_BATCH, GC.GUARD_CONFIG_BATCH_EXECUTE_SELECTOR, params, vault, BIG);
  const gc = new GuardController(publicClient, broadcaster.client, vault, sepolia);
  return finish(await gc.guardConfigBatchRequestAndApprove(signed, { from: broadcaster.account.address, gas: BIG + 5_000_000n, simulationMode: 'warn-only' }), 'guard batch');
}

/** Owner-signed role batch: create the GENERAL role for the AI key and grant the sign/execute pairs. */
export async function configureRoles(vault, ownerPk, ownerAddr, broadcaster, aiAddr) {
  const sign = getBitValue(createBitmapFromActions([TxAction.SIGN_META_REQUEST_AND_APPROVE]));
  const exec = getBitValue(createBitmapFromActions([TxAction.EXECUTE_META_REQUEST_AND_APPROVE]));
  const grant = (role, sel, bitmap) => ({ actionType: RoleConfigActionType.ADD_FUNCTION_TO_ROLE, data: encodeAddFunctionToRole(publicClient, RBAC_DEFS, role, { functionSelector: sel, grantedActionsBitmap: bitmap, handlerForSelectors: [sel] }) });
  const actions = [
    { actionType: RoleConfigActionType.CREATE_ROLE, data: encodeCreateRole(publicClient, RBAC_DEFS, GENERAL_ROLE, 1n) },
    { actionType: RoleConfigActionType.ADD_WALLET, data: encodeAddWallet(publicClient, RBAC_DEFS, GENERAL_ROLE_HASH, aiAddr) },
    grant(GENERAL_ROLE_HASH, GC.REQUEST_AND_APPROVE_EXECUTION_SELECTOR, sign),
    grant(GENERAL_ROLE_HASH, TURN_SEL, sign),
    grant(GENERAL_ROLE_HASH, ORDERS_SEL, sign),
    grant(EngineBlox.BROADCASTER_ROLE, TURN_SEL, exec),
    grant(EngineBlox.BROADCASTER_ROLE, ORDERS_SEL, exec),
  ];
  const params = roleConfigBatchExecutionParams(publicClient, RBAC_DEFS, actions);
  const signed = await signAs(vault, ownerAddr, ownerPk, RB.ROLE_CONFIG_BATCH_META_SELECTOR, RB_OP.ROLE_CONFIG_BATCH, RB.ROLE_CONFIG_BATCH_EXECUTE_SELECTOR, params, vault, BIG);
  const rbac = new RuntimeRBAC(publicClient, broadcaster.client, vault, sepolia);
  return finish(await rbac.roleConfigBatchRequestAndApprove(signed, { from: broadcaster.account.address, gas: BIG + 5_000_000n, simulationMode: 'warn-only' }), 'role batch');
}

/**
 * The AI signs, its broadcaster submits: the vault calls `target` with `calldata`.
 * Returns { receipt, ok, error }. ok=false when the vault refused the action or the game call reverted.
 */
export async function vaultCall(vault, aiAcct, aiPk, broadcaster, target, calldata, opType, gasLimit = 40_000_000n) {
  const selector = calldata.slice(0, 10);
  const signed = await signAs(vault, aiAcct, aiPk, GC.REQUEST_AND_APPROVE_EXECUTION_SELECTOR, opType, selector, `0x${calldata.slice(10)}`, target, gasLimit);
  const gc = new GuardController(publicClient, broadcaster.client, vault, sepolia);
  const res = await gc.requestAndApproveExecution(signed, { from: broadcaster.account.address, gas: gasLimit + 8_000_000n, simulationMode: 'warn-only' });
  const receipt = await res.wait();
  let ok = receipt.status === 'success';
  let error;
  const outs = readInnerOutcomes(receipt, { address: vault });
  const bad = outs.find((o) => o.statusName !== 'COMPLETED');
  if (bad || !outs.length) { ok = false; error = bad ? `vault record ${bad.statusName}` : 'no vault record'; }
  return { receipt, ok, error, hash: res.hash };
}

export async function grantHandler(vault, ownerPk, ownerAddr, broadcaster) {
  const sign = getBitValue(createBitmapFromActions([TxAction.SIGN_META_REQUEST_AND_APPROVE]));
  const h = GC.REQUEST_AND_APPROVE_EXECUTION_SELECTOR;
  const actions = [{ actionType: RoleConfigActionType.ADD_FUNCTION_TO_ROLE, data: encodeAddFunctionToRole(publicClient, RBAC_DEFS, GENERAL_ROLE_HASH, { functionSelector: h, grantedActionsBitmap: sign, handlerForSelectors: [h] }) }];
  const params = roleConfigBatchExecutionParams(publicClient, RBAC_DEFS, actions);
  const signed = await signAs(vault, ownerAddr, ownerPk, RB.ROLE_CONFIG_BATCH_META_SELECTOR, RB_OP.ROLE_CONFIG_BATCH, RB.ROLE_CONFIG_BATCH_EXECUTE_SELECTOR, params, vault, BIG);
  const rbac = new RuntimeRBAC(publicClient, broadcaster.client, vault, sepolia);
  return finish(await rbac.roleConfigBatchRequestAndApprove(signed, { from: broadcaster.account.address, gas: BIG + 5_000_000n, simulationMode: 'warn-only' }), 'handler grant');
}
