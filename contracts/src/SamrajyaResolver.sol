// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Strings} from "@openzeppelin/contracts/utils/Strings.sol";
import {IGameView, IERC20Bal} from "./SamrajyaNames.sol";

interface INames {
    function entityOf(bytes32 labelHash) external view returns (uint256);
    function custom(uint256 entity, string calldata key) external view returns (string memory);
    function parentLabel() external view returns (string memory);
}

/// @title Samrajya on ENSv2: the resolver.
/// @notice ENSIP-10 resolver for samrajya.eth and every subname. Records are read live from the game,
/// so a country's owner, troops and level are always current; owner-written records come from SamrajyaNames.
contract SamrajyaResolver {
    using Strings for uint256;

    bytes4 internal constant EXTENDED_RESOLVER = 0x9061b923; // IExtendedResolver
    bytes4 internal constant ERC165 = 0x01ffc9a7;
    bytes4 internal constant TEXT = 0x59d1d43c; // text(bytes32,string)
    bytes4 internal constant ADDR = 0x3b3b57de; // addr(bytes32)
    bytes4 internal constant ADDR_COIN = 0xf1cb7e06; // addr(bytes32,uint256)

    IGameView public immutable game;
    INames public immutable names;
    string[4] internal RES = ["FOOD", "OIL", "STEEL", "GOLD"];
    string[5] internal TIER = ["", "Superpower", "Major power", "Medium power", "Small nation"];

    constructor(IGameView game_, INames names_) {
        game = game_;
        names = names_;
    }

    function supportsInterface(bytes4 id) external pure returns (bool) {
        return id == EXTENDED_RESOLVER || id == ERC165;
    }

    /// @notice ENSIP-10 extended resolution: answers addr and text for every samrajya name.
    function resolve(bytes calldata name, bytes calldata data) external view returns (bytes memory) {
        (string memory label, bool isParent) = _firstLabel(name);
        uint256 e = isParent ? 0 : names.entityOf(keccak256(bytes(label)));
        bytes4 sel = bytes4(data[:4]);
        if (sel == ADDR || sel == ADDR_COIN) {
            address a = _addrOf(e);
            if (sel == ADDR) return abi.encode(a);
            (, uint256 coin) = abi.decode(data[4:], (bytes32, uint256));
            return abi.encode(coin == 60 ? abi.encodePacked(a) : bytes(""));
        }
        if (sel == TEXT) {
            (, string memory key) = abi.decode(data[4:], (bytes32, string));
            return abi.encode(text(e, key));
        }
        return abi.encode(bytes(""));
    }

    function _addrOf(uint256 e) internal view returns (address) {
        if (e == 0) return address(game);
        if (e > 1000) return game.agents(e - 1000);
        uint8 o = game.country(uint16(e - 1)).owner;
        return o == 0 ? address(names) : game.agents(o);
    }

    /// @notice Text record for an entity (0 = the game itself).
    function text(uint256 e, string memory key) public view returns (string memory) {
        bytes32 k = keccak256(bytes(key));
        if (e == 0) {
            if (k == keccak256("round")) return uint256(game.round()).toString();
            if (k == keccak256("turn")) return game.playerName(game.current());
            if (k == keccak256("description")) {
                return string.concat("Samrajya: four AI generals fight for the world. Round ", uint256(game.round()).toString(),
                    game.finished() ? string.concat(", won by ", game.playerName(game.winner())) : string.concat(", ", game.playerName(game.current()), " to move"));
            }
            return _c(0, key);
        }
        if (e > 1000) return _generalText(e - 1000, k, key);
        return _countryText(uint16(e - 1), k, key);
    }

    function _countryText(uint16 c, bytes32 k, string memory key) internal view returns (string memory) {
        IGameView.Country memory cc = game.country(c);
        string memory ruler = cc.owner == 0 ? "Neutral" : game.playerName(cc.owner);
        if (k == keccak256("owner")) return ruler;
        if (k == keccak256("troops")) return uint256(cc.troops).toString();
        if (k == keccak256("resource")) return RES[cc.res];
        if (k == keccak256("tier")) return TIER[cc.tier];
        if (k == keccak256("level")) return uint256(cc.level).toString();
        if (k == keccak256("output")) return game.output(c).toString();
        if (k == keccak256("upgradeCost")) return game.upgradeCost(c).toString();
        if (k == keccak256("coastal")) return cc.coastal ? "true" : "false";
        if (k == keccak256("description")) {
            return string.concat(TIER[cc.tier], " producing ", game.output(c).toString(), " ", RES[cc.res], " per turn. Ruled by ",
                ruler, ", defended by ", uint256(cc.troops).toString(), " troops.");
        }
        return _c(1 + c, key);
    }

    function _generalText(uint256 p, bytes32 k, string memory key) internal view returns (string memory) {
        (uint256 n, uint256 out_) = game.countriesOf(uint8(p));
        if (k == keccak256("countries")) return n.toString();
        if (k == keccak256("income")) return out_.toString();
        if (k == keccak256("color")) return game.playerName(p);
        for (uint256 r; r < 4; r++) {
            if (k == keccak256(bytes(_lower(RES[r])))) {
                return (IERC20Bal(game.tokens(r)).balanceOf(game.agents(p)) / 1e18).toString();
            }
        }
        if (k == keccak256("description")) {
            return string.concat("General ", game.playerName(p), " of Samrajya. Rules ", n.toString(), " countries earning ",
                out_.toString(), " resources per turn.");
        }
        return _c(1000 + p, key);
    }

    function _lower(string memory s) internal pure returns (string memory) {
        bytes memory b = bytes(s);
        for (uint256 i; i < b.length; i++) if (b[i] >= 0x41 && b[i] <= 0x5a) b[i] = bytes1(uint8(b[i]) + 32);
        return string(b);
    }

    /// @dev DNS-encoded name -> first label; isParent when the name is "<parent>.eth" itself.
    function _firstLabel(bytes calldata name) internal view returns (string memory label, bool isParent) {
        uint256 len = uint8(name[0]);
        label = string(name[1:1 + len]);
        isParent = keccak256(bytes(label)) == keccak256(bytes(names.parentLabel())) && uint8(name[1 + len]) == 3;
    }


    function _c(uint256 e, string memory key) internal view returns (string memory) {
        return names.custom(e, key);
    }
}
