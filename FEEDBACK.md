# Uniswap v4: builder feedback

Built for Samrajya: three v4 pools (FOOD/GOLD, OIL/GOLD, STEEL/GOLD) owned by a `Bank` contract that swaps through `PoolManager.unlock`, plus a `GateHook` (`beforeSwap`, `beforeAddLiquidity`) that only admits the game. Code: `contracts/src/Bank.sol`, `contracts/src/GateHook.sol`.

## What worked well
- The singleton + flash accounting model made a two-hop swap (resource → GOLD → resource) clean: two `swap` calls inside one `unlock`, settle the input and take the output.
- `StateLibrary.getSlot0` / `getLiquidity` made the live price/reserve readout for our charts straightforward.
- Hook permission flags encoded in the address are simple once understood, and `deployCodeTo` makes local testing of flagged hooks painless.

## Friction
- **Hook address mining** has to be redone whenever constructor args change (our hook takes the bank address). A documented CREATE2 helper in v4-core (not only periphery) would help projects that only depend on core.
- **Implementing `IHooks` directly** means stubbing all 10 callbacks. A minimal base contract in core (or a clearer pointer to `BaseHook` in periphery) would cut boilerplate.
- **Testnet gas changes**: on Sepolia today, contract creation and new storage are priced far above what Foundry simulates, so `forge script` estimates were ~7x too low and deployments ran out of gas. A note in the deployment docs on estimating against the live chain (or keeping hook/router contracts small) would save time.
- Reading **per-pool reserves** isn't direct. We derive virtual reserves from liquidity and sqrtPrice for a full-range position. A helper or doc snippet for "show this pool's reserves in a UI" would help.
- `PoolOperation.sol` moved the param structs (`SwapParams`, `ModifyLiquidityParams`) out of `IPoolManager`. Many examples online still import them from the old place.

## Ideas
- A first-party "permissioned pool" hook template (allowlist of swappers/LPs) would be a great starter for games and closed markets like ours.
