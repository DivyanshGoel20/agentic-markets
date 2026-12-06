// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Strings} from "@openzeppelin/contracts/utils/Strings.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "v4-core/types/PoolId.sol";
import {Currency} from "v4-core/types/Currency.sol";

interface IBankView {
    function poolKey(uint8 r) external view returns (PoolKey memory);
    function poolState(uint8 r)
        external
        view
        returns (uint160 sqrtPriceX96, uint128 liquidity, uint256 resourceReserve, uint256 goldReserve, uint256 priceInGold);
    function poolManager() external view returns (address);
}

/// @title ENS names for a war's Uniswap v4 pools.
/// @notice food-market.<war>.samrajya.eth, oil-market..., steel-market... resolve live from the pool:
/// its v4 Pool ID, pair, fee, hook, price and reserves. addr() is the Uniswap v4 PoolManager that holds it.
contract MarketResolver {
    using Strings for uint256;
    using PoolIdLibrary for PoolKey;

    bytes4 internal constant EXTENDED_RESOLVER = 0x9061b923;
    bytes4 internal constant ERC165 = 0x01ffc9a7;
    bytes4 internal constant TEXT = 0x59d1d43c;
    bytes4 internal constant ADDR = 0x3b3b57de;
    bytes4 internal constant ADDR_COIN = 0xf1cb7e06;

    IBankView public immutable bank;
    string[3] internal NAME = ["FOOD", "OIL", "STEEL"];

    constructor(IBankView bank_) {
        bank = bank_;
    }

    function supportsInterface(bytes4 id) external pure returns (bool) {
        return id == EXTENDED_RESOLVER || id == ERC165;
    }

    function resolve(bytes calldata name, bytes calldata data) external view returns (bytes memory) {
        uint8 r = _market(name);
        bytes4 sel = bytes4(data[:4]);
        address pm = bank.poolManager();
        if (sel == ADDR) return abi.encode(pm);
        if (sel == ADDR_COIN) {
            (, uint256 coin) = abi.decode(data[4:], (bytes32, uint256));
            return abi.encode(coin == 60 ? abi.encodePacked(pm) : bytes(""));
        }
        if (sel == TEXT) {
            (, string memory key) = abi.decode(data[4:], (bytes32, string));
            return abi.encode(text(r, key));
        }
        return abi.encode(bytes(""));
    }

    function text(uint8 r, string memory key) public view returns (string memory) {
        bytes32 k = keccak256(bytes(key));
        PoolKey memory pk = bank.poolKey(r);
        (,, uint256 res, uint256 gold, uint256 price) = bank.poolState(r);
        if (k == keccak256("poolId")) return uint256(PoolId.unwrap(pk.toId())).toHexString(32);
        if (k == keccak256("pair")) return string.concat(NAME[r], "/GOLD");
        if (k == keccak256("fee")) return string.concat((uint256(pk.fee) / 100).toString(), " bps");
        if (k == keccak256("hook")) return uint256(uint160(address(pk.hooks))).toHexString(20);
        if (k == keccak256("poolManager")) return uint256(uint160(bank.poolManager())).toHexString(20);
        if (k == keccak256("price")) return _dec(price);
        if (k == keccak256("reserves")) return string.concat(_dec(res), " ", NAME[r], " / ", _dec(gold), " GOLD");
        if (k == keccak256("description")) {
            return string.concat("Uniswap v4 pool ", NAME[r], "/GOLD (0.3%), gated to the Samrajya game. 1 ", NAME[r], " = ", _dec(price), " GOLD.");
        }
        return "";
    }

    /// @dev first label "food-market" / "oil-market" / "steel-market" -> 0 / 1 / 2
    function _market(bytes calldata name) internal pure returns (uint8) {
        uint8 c = uint8(name[1]);
        if (c == 0x6f) return 1; // o
        if (c == 0x73) return 2; // s
        return 0; // f
    }

    function _dec(uint256 wad) internal pure returns (string memory) {
        uint256 whole = wad / 1e18;
        uint256 frac = (wad % 1e18) / 1e14; // 4 decimals
        string memory f = frac.toString();
        while (bytes(f).length < 4) f = string.concat("0", f);
        return string.concat(whole.toString(), ".", f);
    }
}
