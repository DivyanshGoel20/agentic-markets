// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Strings} from "@openzeppelin/contracts/utils/Strings.sol";

/// @notice ENSv2 PermissionedRegistry (UserRegistry proxy) surface we use.
interface IPermissionedRegistry {
    function register(string calldata label, address owner, address registry, address resolver, uint256 roleBitmap, uint64 expiry)
        external
        returns (uint256);
    function unregister(uint256 anyId) external;
    function ownerOf(uint256 tokenId) external view returns (address);
}

interface IGameView {
    struct Country {
        uint8 tier;
        uint8 res;
        uint8 level;
        uint8 owner;
        bool coastal;
        uint32 troops;
    }

    function country(uint16 id) external view returns (Country memory);
    function agents(uint256 p) external view returns (address);
    function playerName(uint256 p) external view returns (string memory);
    function playerOf(address a) external view returns (uint8);
    function round() external view returns (uint32);
    function current() external view returns (uint8);
    function finished() external view returns (bool);
    function winner() external view returns (uint8);
    function countriesOf(uint8 p) external view returns (uint256 n, uint256 out_);
    function output(uint16 id) external view returns (uint256);
    function upgradeCost(uint16 id) external view returns (uint256);
    function tokens(uint256 i) external view returns (address);
}

interface IERC20Bal {
    function balanceOf(address) external view returns (uint256);
}

/// @title Samrajya on ENSv2.
/// @notice Every country is a subname (india.samrajya.eth) whose ENS ownership follows conquest.
/// Every general is a subname (red.samrajya.eth). The resolver answers records live from the game,
/// so `troops`, `owner`, `level` are always true, and owners can write their own orders into records.
contract SamrajyaENS {
    using Strings for uint256;

    bytes4 internal constant EXTENDED_RESOLVER = 0x9061b923; // IExtendedResolver
    bytes4 internal constant ERC165 = 0x01ffc9a7;
    bytes4 internal constant TEXT = 0x59d1d43c; // text(bytes32,string)
    bytes4 internal constant ADDR = 0x3b3b57de; // addr(bytes32)
    bytes4 internal constant ADDR_COIN = 0xf1cb7e06; // addr(bytes32,uint256)

    address public immutable admin;
    IGameView public immutable game;
    IPermissionedRegistry public registry; // the UserRegistry that samrajya.eth points at
    uint64 public expiry;
    string public parentLabel; // "samrajya"

    // label hash -> 1 + country id, or 1001 + player id for generals
    mapping(bytes32 => uint256) public entityOf;
    string[] public countryLabel;
    string[5] public generalLabel;
    // owner-written records: entity -> key -> value
    mapping(uint256 => mapping(string => string)) internal _custom;

    string[4] internal RES = ["FOOD", "OIL", "STEEL", "GOLD"];
    string[5] internal TIER = ["", "Superpower", "Major power", "Medium power", "Small nation"];

    event OrdersSet(uint256 indexed entity, string key, string value);
    event NameMoved(uint16 indexed country, address indexed newOwner);

    error NotAdmin();
    error NotGame();
    error NotYours();
    error Reserved();

    constructor(IGameView game_, string memory parentLabel_) {
        admin = msg.sender;
        game = game_;
        parentLabel = parentLabel_;
    }

    modifier onlyAdmin() {
        if (msg.sender != admin) revert NotAdmin();
        _;
    }

    // ------------------------------------------------------------- setup
    function setRegistry(IPermissionedRegistry r, uint64 expiry_) external onlyAdmin {
        registry = r;
        expiry = expiry_;
    }

    function addCountryLabels(string[] calldata labels) external onlyAdmin {
        for (uint256 i; i < labels.length; i++) {
            entityOf[keccak256(bytes(labels[i]))] = 1 + countryLabel.length;
            countryLabel.push(labels[i]);
        }
    }

    function setGeneralLabels(string[4] calldata labels) external onlyAdmin {
        for (uint256 p = 1; p <= 4; p++) {
            generalLabel[p] = labels[p - 1];
            entityOf[keccak256(bytes(labels[p - 1]))] = 1000 + p;
        }
    }

    /// @notice Register country names [from, to) to their current holders (neutral ones stay with this contract).
    function registerCountries(uint16 from, uint16 to) external onlyAdmin {
        for (uint16 c = from; c < to; c++) {
            uint8 o = game.country(c).owner;
            _register(countryLabel[c], o == 0 ? address(this) : game.agents(o));
        }
    }

    function registerGenerals() external onlyAdmin {
        for (uint256 p = 1; p <= 4; p++) _register(generalLabel[p], game.agents(p));
    }

    // ------------------------------------------------------------- game hook
    /// @notice Called by the game whenever a country changes hands: the ENS name moves with it.
    function countryOwnerChanged(uint16 c, address newOwner) external {
        if (msg.sender != address(game)) revert NotGame();
        if (address(registry) == address(0) || c >= countryLabel.length) return;
        string memory label = countryLabel[c];
        uint256 lh = uint256(keccak256(bytes(label)));
        try registry.unregister(lh) {} catch {}
        _register(label, newOwner == address(0) ? address(this) : newOwner);
        emit NameMoved(c, newOwner);
    }

    function _register(string memory label, address owner) internal {
        registry.register(label, owner, address(0), address(this), 0, expiry);
    }

    // ------------------------------------------------------------- orders (owner-written records)
    /// @notice The ruler of a country (or a general on its own name) writes a record, e.g.
    /// key "orders" = "hold 10 troops, never trade away". Live game keys are reserved.
    function setRecord(string calldata label, string calldata key, string calldata value) external {
        uint256 e = entityOf[keccak256(bytes(label))];
        if (e == 0) revert NotYours();
        address ruler;
        if (e > 1000) ruler = game.agents(e - 1000);
        else {
            uint8 o = game.country(uint16(e - 1)).owner;
            ruler = o == 0 ? address(0) : game.agents(o);
        }
        if (msg.sender != ruler) revert NotYours();
        if (_isLive(key)) revert Reserved();
        _custom[e][key] = value;
        emit OrdersSet(e, key, value);
    }

    // ------------------------------------------------------------- resolver
    function supportsInterface(bytes4 id) external pure returns (bool) {
        return id == EXTENDED_RESOLVER || id == ERC165;
    }

    /// @notice ENSIP-10 extended resolution: answers addr and text for every samrajya name.
    function resolve(bytes calldata name, bytes calldata data) external view returns (bytes memory) {
        (string memory label, bool isParent) = _firstLabel(name);
        uint256 e = isParent ? 0 : entityOf[keccak256(bytes(label))];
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
        return o == 0 ? address(this) : game.agents(o);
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
            return _custom[0][key];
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
        return _custom[1 + c][key];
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
        return _custom[1000 + p][key];
    }

    function _isLive(string calldata key) internal pure returns (bool) {
        bytes32 k = keccak256(bytes(key));
        return k == keccak256("owner") || k == keccak256("troops") || k == keccak256("resource") || k == keccak256("tier")
            || k == keccak256("level") || k == keccak256("output") || k == keccak256("description") || k == keccak256("countries")
            || k == keccak256("income") || k == keccak256("color") || k == keccak256("upgradeCost") || k == keccak256("coastal");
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
        isParent = keccak256(bytes(label)) == keccak256(bytes(parentLabel)) && uint8(name[1 + len]) == 3;
    }

    // ------------------------------------------------------------- ERC1155 receiver (holds neutral names)
    function onERC1155Received(address, address, uint256, uint256, bytes calldata) external pure returns (bytes4) {
        return this.onERC1155Received.selector;
    }

    function onERC1155BatchReceived(address, address, uint256[] calldata, uint256[] calldata, bytes calldata)
        external
        pure
        returns (bytes4)
    {
        return this.onERC1155BatchReceived.selector;
    }
}
