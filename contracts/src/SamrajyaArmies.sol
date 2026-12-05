// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Strings} from "@openzeppelin/contracts/utils/Strings.sol";
import {IPermissionedRegistry} from "./SamrajyaNames.sol";

interface IArmyGame {
    struct Army {
        uint8 owner;
        uint8 mode;
        uint16 from;
        uint16 to;
        uint32 troops;
        uint32 arriveRound;
        bool done;
    }

    function army(uint256 id) external view returns (Army memory);
    function agents(uint256 p) external view returns (address);
    function playerName(uint256 p) external view returns (string memory);
}

interface ICountryLabels {
    function countryLabel(uint256 i) external view returns (string memory);
}

/// @title Armies on ENSv2: every army on the march is a temporary subname of its general.
/// @notice `army12.red.samrajya.eth` exists while army 12 is travelling and is removed when it arrives.
/// Each general's name points to its own UserRegistry; this contract registers, removes and resolves the
/// army names (it holds only the register / unregister roles on those registries).
contract SamrajyaArmies {
    using Strings for uint256;

    bytes4 internal constant EXTENDED_RESOLVER = 0x9061b923;
    bytes4 internal constant ERC165 = 0x01ffc9a7;
    bytes4 internal constant TEXT = 0x59d1d43c;
    bytes4 internal constant ADDR = 0x3b3b57de;
    bytes4 internal constant ADDR_COIN = 0xf1cb7e06;
    uint64 public constant LIFETIME = 6 hours; // safety expiry; names are removed on arrival

    address public immutable admin;
    IArmyGame public immutable game;
    ICountryLabels public immutable labels;
    IPermissionedRegistry[5] public registryOf; // per general 1..4
    mapping(uint256 => bool) public named;

    string[3] internal MODE = ["land", "sea", "air"];

    event ArmyNamed(uint256 indexed id, uint8 indexed general);
    event ArmyRetired(uint256 indexed id, uint8 indexed general);

    error NotAdmin();

    constructor(IArmyGame game_, ICountryLabels labels_) {
        admin = msg.sender;
        game = game_;
        labels = labels_;
    }

    function setRegistries(IPermissionedRegistry[4] calldata regs) external {
        if (msg.sender != admin) revert NotAdmin();
        for (uint256 p = 1; p <= 4; p++) registryOf[p] = regs[p - 1];
    }

    /// @notice Names armies that are marching and retires armies that have arrived. Anyone may call.
    function sync(uint256[] calldata ids) external {
        for (uint256 i; i < ids.length; i++) {
            uint256 id = ids[i];
            IArmyGame.Army memory a = game.army(id);
            IPermissionedRegistry reg = registryOf[a.owner];
            if (address(reg) == address(0)) continue;
            string memory label = string.concat("army", id.toString());
            if (!a.done && !named[id]) {
                named[id] = true;
                reg.register(label, game.agents(a.owner), address(0), address(this), 0, uint64(block.timestamp) + LIFETIME);
                emit ArmyNamed(id, a.owner);
            } else if (a.done && named[id]) {
                named[id] = false;
                try reg.unregister(uint256(keccak256(bytes(label)))) {} catch {}
                emit ArmyRetired(id, a.owner);
            }
        }
    }

    // ------------------------------------------------------------- resolver for armyN.<general>.samrajya.eth
    function supportsInterface(bytes4 id) external pure returns (bool) {
        return id == EXTENDED_RESOLVER || id == ERC165;
    }

    function resolve(bytes calldata name, bytes calldata data) external view returns (bytes memory) {
        uint256 id = _armyId(name);
        IArmyGame.Army memory a = game.army(id);
        bytes4 sel = bytes4(data[:4]);
        address who = game.agents(a.owner);
        if (sel == ADDR) return abi.encode(who);
        if (sel == ADDR_COIN) {
            (, uint256 coin) = abi.decode(data[4:], (bytes32, uint256));
            return abi.encode(coin == 60 ? abi.encodePacked(who) : bytes(""));
        }
        if (sel == TEXT) {
            (, string memory key) = abi.decode(data[4:], (bytes32, string));
            return abi.encode(text(id, key));
        }
        return abi.encode(bytes(""));
    }

    function text(uint256 id, string memory key) public view returns (string memory) {
        IArmyGame.Army memory a = game.army(id);
        bytes32 k = keccak256(bytes(key));
        if (k == keccak256("troops")) return uint256(a.troops).toString();
        if (k == keccak256("from")) return labels.countryLabel(a.from);
        if (k == keccak256("to")) return labels.countryLabel(a.to);
        if (k == keccak256("mode")) return MODE[a.mode];
        if (k == keccak256("arrives")) return uint256(a.arriveRound).toString();
        if (k == keccak256("general")) return game.playerName(a.owner);
        if (k == keccak256("status")) return a.done ? "arrived" : "marching";
        if (k == keccak256("description")) {
            return string.concat(game.playerName(a.owner), " army of ", uint256(a.troops).toString(), " troops moving by ", MODE[a.mode],
                " from ", labels.countryLabel(a.from), " to ", labels.countryLabel(a.to), ", arriving in round ", uint256(a.arriveRound).toString(), ".");
        }
        return "";
    }

    /// @dev "army12" -> 12
    function _armyId(bytes calldata name) internal pure returns (uint256 id) {
        uint256 len = uint8(name[0]);
        for (uint256 i = 5; i <= len; i++) {
            uint8 c = uint8(name[i]);
            if (c < 48 || c > 57) break;
            id = id * 10 + (c - 48);
        }
    }
}
