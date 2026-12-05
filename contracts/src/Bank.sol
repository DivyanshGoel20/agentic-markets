// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "v4-core/interfaces/callback/IUnlockCallback.sol";
import {IHooks} from "v4-core/interfaces/IHooks.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "v4-core/types/PoolId.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {BalanceDelta} from "v4-core/types/BalanceDelta.sol";
import {TickMath} from "v4-core/libraries/TickMath.sol";
import {StateLibrary} from "v4-core/libraries/StateLibrary.sol";
import {ModifyLiquidityParams, SwapParams} from "v4-core/types/PoolOperation.sol";
import {Resource} from "./Resource.sol";

/// @title The Bank: three Uniswap v4 pools (FOOD/GOLD, OIL/GOLD, STEEL/GOLD) the generals trade on.
/// @dev Only the game can trade through the bank, and the pools' gate hook only lets the bank in.
contract Bank is IUnlockCallback {
    using PoolIdLibrary for PoolKey;
    using StateLibrary for IPoolManager;

    uint8 internal constant GOLD = 3;
    int24 public constant TICK_SPACING = 60;
    uint24 public constant FEE = 3000; // 0.3%

    IPoolManager public immutable poolManager;
    address public immutable admin;
    Resource[4] public tokens;
    IHooks public hook;
    address public game;
    PoolKey[3] internal _keys; // index = resource 0..2, each paired with GOLD

    error NotAdmin();
    error NotGame();
    error NotPoolManager();
    error Slippage();

    struct SwapJob {
        address agent;
        uint8 tokenIn;
        uint8 tokenOut;
        uint256 amountIn;
    }

    constructor(IPoolManager pm, Resource[4] memory tokens_) {
        poolManager = pm;
        admin = msg.sender;
        tokens = tokens_;
    }

    function setGame(address game_) external {
        if (msg.sender != admin) revert NotAdmin();
        game = game_;
    }

    /// @notice Create the three pools at a 1:1 price and seed them with liquidity held by the bank.
    function initPools(IHooks hook_, uint256 liquidityPerPool) external {
        if (msg.sender != admin) revert NotAdmin();
        hook = hook_;
        for (uint8 r; r < 3; r++) {
            _keys[r] = _key(r);
            poolManager.initialize(_keys[r], TickMath.getSqrtPriceAtTick(0));
        }
        poolManager.unlock(abi.encode(uint8(1), abi.encode(liquidityPerPool)));
    }

    function poolKey(uint8 r) external view returns (PoolKey memory) {
        return _keys[r];
    }

    /// @notice Live pool state for charts: price of the resource in GOLD (1e18 scale) and the
    /// virtual reserves implied by the pool's full-range liquidity.
    function poolState(uint8 r)
        public
        view
        returns (uint160 sqrtPriceX96, uint128 liquidity, uint256 resourceReserve, uint256 goldReserve, uint256 priceInGold)
    {
        PoolKey memory k = _keys[r];
        PoolId id = k.toId();
        (sqrtPriceX96,,,) = poolManager.getSlot0(id);
        liquidity = poolManager.getLiquidity(id);
        // reserves: x = L / sqrtP, y = L * sqrtP (Q96 math)
        uint256 r0 = (uint256(liquidity) << 96) / sqrtPriceX96;
        uint256 r1 = (uint256(liquidity) * sqrtPriceX96) >> 96;
        bool resIs0 = Currency.unwrap(k.currency0) == address(tokens[r]);
        (resourceReserve, goldReserve) = resIs0 ? (r0, r1) : (r1, r0);
        priceInGold = resourceReserve == 0 ? 0 : (goldReserve * 1e18) / resourceReserve;
    }

    function swap(address agent, uint8 tokenIn, uint8 tokenOut, uint256 amountIn, uint256 minOut)
        external
        returns (uint256 amountOut)
    {
        if (msg.sender != game) revert NotGame();
        bytes memory res = poolManager.unlock(abi.encode(uint8(2), abi.encode(SwapJob(agent, tokenIn, tokenOut, amountIn))));
        amountOut = abi.decode(res, (uint256));
        if (amountOut < minOut) revert Slippage();
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        if (msg.sender != address(poolManager)) revert NotPoolManager();
        (uint8 kind, bytes memory inner) = abi.decode(data, (uint8, bytes));
        if (kind == 1) {
            uint256 liq = abi.decode(inner, (uint256));
            for (uint8 r; r < 3; r++) {
                (BalanceDelta d,) = poolManager.modifyLiquidity(
                    _keys[r],
                    ModifyLiquidityParams({
                        tickLower: TickMath.minUsableTick(TICK_SPACING),
                        tickUpper: TickMath.maxUsableTick(TICK_SPACING),
                        liquidityDelta: int256(liq),
                        salt: bytes32(0)
                    }),
                    ""
                );
                _settle(_keys[r].currency0, address(this), uint256(uint128(-d.amount0())));
                _settle(_keys[r].currency1, address(this), uint256(uint128(-d.amount1())));
            }
            return "";
        }
        SwapJob memory j = abi.decode(inner, (SwapJob));
        uint256 out_;
        if (j.tokenIn == GOLD || j.tokenOut == GOLD) {
            out_ = _hop(j.tokenIn, j.tokenOut, j.amountIn, j.agent, j.agent);
        } else {
            uint256 gold = _hop(j.tokenIn, GOLD, j.amountIn, j.agent, address(this));
            out_ = _hop(GOLD, j.tokenOut, gold, address(this), j.agent);
        }
        return abi.encode(out_);
    }

    /// @dev One exact-input swap in the resource/GOLD pool; pays from `payer`, sends output to `to`.
    function _hop(uint8 tIn, uint8 tOut, uint256 amountIn, address payer, address to) internal returns (uint256 out_) {
        uint8 r = tIn == GOLD ? tOut : tIn;
        PoolKey memory k = _keys[r];
        bool zeroForOne = Currency.unwrap(k.currency0) == address(tokens[tIn]);
        BalanceDelta d = poolManager.swap(
            k,
            SwapParams({
                zeroForOne: zeroForOne,
                amountSpecified: -int256(amountIn),
                sqrtPriceLimitX96: zeroForOne ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1
            }),
            ""
        );
        (int128 a0, int128 a1) = (d.amount0(), d.amount1());
        uint256 paid = uint256(uint128(zeroForOne ? -a0 : -a1));
        out_ = uint256(uint128(zeroForOne ? a1 : a0));
        _settle(Currency.wrap(address(tokens[tIn])), payer, paid);
        poolManager.take(Currency.wrap(address(tokens[tOut])), to, out_);
    }

    function _settle(Currency c, address payer, uint256 amount) internal {
        if (amount == 0) return;
        poolManager.sync(c);
        Resource(Currency.unwrap(c)).move(payer, address(poolManager), amount);
        poolManager.settle();
    }

    function _key(uint8 r) internal view returns (PoolKey memory k) {
        address a = address(tokens[r]);
        address g = address(tokens[GOLD]);
        (address t0, address t1) = a < g ? (a, g) : (g, a);
        k = PoolKey({
            currency0: Currency.wrap(t0),
            currency1: Currency.wrap(t1),
            fee: FEE,
            tickSpacing: TICK_SPACING,
            hooks: hook
        });
    }
}
