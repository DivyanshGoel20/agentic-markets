// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IHooks} from "v4-core/interfaces/IHooks.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {BalanceDelta} from "v4-core/types/BalanceDelta.sol";
import {BeforeSwapDelta, BeforeSwapDeltaLibrary} from "v4-core/types/BeforeSwapDelta.sol";
import {ModifyLiquidityParams, SwapParams} from "v4-core/types/PoolOperation.sol";

/// @title Game-only gate: the resource pools only accept swaps and liquidity from the Samrajya bank.
/// @dev Outsiders cannot trade the generals' markets, so every price move comes from the game.
/// Address must carry BEFORE_ADD_LIQUIDITY (1<<11) | BEFORE_SWAP (1<<7) flags only.
contract GateHook is IHooks {
    IPoolManager public immutable poolManager;
    address public immutable bank;

    event Trade(address indexed bank, bool zeroForOne, int256 amountSpecified);

    error OnlyPoolManager();
    error GameOnly(address sender);
    error HookNotImplemented();

    constructor(IPoolManager pm, address bank_) {
        poolManager = pm;
        bank = bank_;
    }

    modifier gate(address sender) {
        if (msg.sender != address(poolManager)) revert OnlyPoolManager();
        if (sender != bank) revert GameOnly(sender);
        _;
    }

    function beforeSwap(address sender, PoolKey calldata, SwapParams calldata p, bytes calldata)
        external
        gate(sender)
        returns (bytes4, BeforeSwapDelta, uint24)
    {
        emit Trade(sender, p.zeroForOne, p.amountSpecified);
        return (IHooks.beforeSwap.selector, BeforeSwapDeltaLibrary.ZERO_DELTA, 0);
    }

    function beforeAddLiquidity(address sender, PoolKey calldata, ModifyLiquidityParams calldata, bytes calldata)
        external
        view
        gate(sender)
        returns (bytes4)
    {
        return IHooks.beforeAddLiquidity.selector;
    }

    // ---- unused hook points (not enabled by the address flags)
    function beforeInitialize(address, PoolKey calldata, uint160) external pure returns (bytes4) {
        revert HookNotImplemented();
    }

    function afterInitialize(address, PoolKey calldata, uint160, int24) external pure returns (bytes4) {
        revert HookNotImplemented();
    }

    function afterAddLiquidity(address, PoolKey calldata, ModifyLiquidityParams calldata, BalanceDelta, BalanceDelta, bytes calldata)
        external
        pure
        returns (bytes4, BalanceDelta)
    {
        revert HookNotImplemented();
    }

    function beforeRemoveLiquidity(address, PoolKey calldata, ModifyLiquidityParams calldata, bytes calldata)
        external
        pure
        returns (bytes4)
    {
        revert HookNotImplemented();
    }

    function afterRemoveLiquidity(address, PoolKey calldata, ModifyLiquidityParams calldata, BalanceDelta, BalanceDelta, bytes calldata)
        external
        pure
        returns (bytes4, BalanceDelta)
    {
        revert HookNotImplemented();
    }

    function afterSwap(address, PoolKey calldata, SwapParams calldata, BalanceDelta, bytes calldata)
        external
        pure
        returns (bytes4, int128)
    {
        revert HookNotImplemented();
    }

    function beforeDonate(address, PoolKey calldata, uint256, uint256, bytes calldata) external pure returns (bytes4) {
        revert HookNotImplemented();
    }

    function afterDonate(address, PoolKey calldata, uint256, uint256, bytes calldata) external pure returns (bytes4) {
        revert HookNotImplemented();
    }
}
