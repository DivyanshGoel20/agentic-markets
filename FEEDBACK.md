# Builder feedback

Sections: [Uniswap v4](#uniswap-v4) · [Bloxchain Protocol](#bloxchain-protocol)

## Uniswap v4

Built for Samrajya: three v4 pools (FOOD/GOLD, OIL/GOLD, STEEL/GOLD) owned by a `Bank` contract that swaps through `PoolManager.unlock`, plus a `GateHook` (`beforeSwap`, `beforeAddLiquidity`) that only admits the game. Code: `contracts/src/Bank.sol`, `contracts/src/GateHook.sol`.

### What worked well
- The singleton + flash accounting model made a two-hop swap (resource → GOLD → resource) clean: two `swap` calls inside one `unlock`, settle the input and take the output.
- `StateLibrary.getSlot0` / `getLiquidity` made the live price/reserve readout for our charts straightforward.
- Hook permission flags encoded in the address are simple once understood, and `deployCodeTo` makes local testing of flagged hooks painless.

### Friction
- **Hook address mining** has to be redone whenever constructor args change (our hook takes the bank address). A documented CREATE2 helper in v4-core (not only periphery) would help projects that only depend on core.
- **Implementing `IHooks` directly** means stubbing all 10 callbacks. A minimal base contract in core (or a clearer pointer to `BaseHook` in periphery) would cut boilerplate.
- **Testnet gas changes**: on Sepolia today, contract creation and new storage are priced far above what Foundry simulates, so `forge script` estimates were ~7x too low and deployments ran out of gas. A note in the deployment docs on estimating against the live chain (or keeping hook/router contracts small) would save time.
- Reading **per-pool reserves** isn't direct. We derive virtual reserves from liquidity and sqrtPrice for a full-range position. A helper or doc snippet for "show this pool's reserves in a UI" would help.
- `PoolOperation.sol` moved the param structs (`SwapParams`, `ModifyLiquidityParams`) out of `IPoolManager`. Many examples online still import them from the old place.

### Ideas
- A first-party "permissioned pool" hook template (allowlist of swappers/LPs) would be a great starter for games and closed markets like ours.

## Bloxchain Protocol

Built for Samrajya: each of the four AI generals plays from its own `BasicAccount` (official `BasicFactory` on Sepolia, `@bloxchain/sdk` 2.0.2). The human commander is the owner, a per-general broadcaster pays gas, and the AI holds a custom `SAMRAJYA_GENERAL` role that may sign only the game's `multicall(bytes[])` and the ENS `setRecord(...)`. Code: `agents/lib/blox.mjs`, `agents/charter-demo.mjs`.

### What worked well
- The three-locks model (initialize, guard batch, role batch) maps cleanly onto "an AI may do exactly these calls and nothing else". Rejections (`TargetNotWhitelisted`, `NoPermission`) are on-chain and easy to show.
- `readInnerOutcomes` made it simple to tell a mined-but-failed record from a real success.
- `official-deployed-addresses.json` with the per-network gas overlay (Glamsterdam Sepolia, 100M tx gas) saved us: without it we would have assumed the old 16.7M cap.
- The provisioning script in the repo (`scripts/sanity-sdk/provision-account.ts`) was the best documentation for real batches.

### Friction
- **Signer needs the handler grant too.** A custom role with `SIGN_META_REQUEST_AND_APPROVE` on our own selector still got `SignerNotAuthorized` until we also granted it on `requestAndApproveExecution` (`0xde0df793`). The docs describe the OWNER/BROADCASTER pair for built-in schemas but not this case for custom roles; one sentence in "the three locks" would help.
- **1-day minimum time-lock on BasicAccount.** We wanted "declared war" and "land deal cooling-off" as Bloxchain time-locks, but a 1-day floor is too long for a turn-based game, so those countdowns live in our game contract. A shorter-floor account variant (or a per-selector delay) would make review-before-settle usable for fast agent loops.
- **Vaults can't receive ERC-1155.** ENSv2 names are ERC-1155 tokens, so a vault can't hold them (the fallback reverts in `onERC1155Received`). We hold names in the general's wallet instead. A receiver hook on BasicAccount would let governed accounts own their identity.
- Mint gas (~77M) made `eth_estimateGas` on public RPCs flaky; documenting "send with the overlay limit, don't estimate" up front would help.

### Ideas
- A small `AgentRole` helper in the SDK: create a role for an agent key and grant sign rights on a list of selectors (including the handler) in one call.
- Read-only views that don't require a wallet client (`NoPermission(0x0)` surprised us in a public dashboard).
