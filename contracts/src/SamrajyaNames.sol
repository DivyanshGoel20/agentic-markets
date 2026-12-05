// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;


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

/// @title Samrajya on ENSv2: the names.
/// @notice Every country is a subname (india.samrajya.eth) whose ENS ownership follows conquest.
/// Every general is a subname (red.samrajya.eth). The resolver answers records live from the game,
/// so `troops`, `owner`, `level` are always true, and owners can write their own orders into records.
contract SamrajyaNames {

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
    mapping(uint256 => mapping(string => string)) public custom;
    address public resolver; // SamrajyaResolver answering every name


    event OrdersSet(uint256 indexed entity, string key, string value);
    event NameMoved(uint16 indexed country, address indexed newOwner);
    event NameOwed(uint16 indexed country, address indexed newOwner);

    mapping(uint16 => address) public pendingOwner; // owner the ENS name should move to
    mapping(address => address) public holderFor; // player (Bloxchain vault) -> wallet that holds its ENS names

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
    function setRegistry(IPermissionedRegistry r, uint64 expiry_, address resolver_) external onlyAdmin {
        registry = r;
        expiry = expiry_;
        resolver = resolver_;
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
            _register(countryLabel[c], o == 0 ? address(this) : _holder(game.agents(o)));
        }
    }

    function registerGenerals() external onlyAdmin {
        for (uint256 p = 1; p <= 4; p++) _register(generalLabel[p], _holder(game.agents(p)));
    }

    /// @notice A vault can't receive ERC-1155 name tokens, so each player's names are held by its general's wallet.
    function setHolders(address[] calldata players, address[] calldata holders) external onlyAdmin {
        for (uint256 i; i < players.length; i++) holderFor[players[i]] = holders[i];
    }

    function _holder(address player) internal view returns (address h) {
        h = holderFor[player];
        if (h == address(0)) h = player;
    }

    // ------------------------------------------------------------- game hook
    /// @notice Called by the game whenever a country changes hands: the ENS name moves with it.
    function countryOwnerChanged(uint16 c, address newOwner) external {
        if (msg.sender != address(game)) revert NotGame();
        if (c >= countryLabel.length) return;
        pendingOwner[c] = newOwner == address(0) ? address(this) : _holder(newOwner);
        emit NameOwed(c, pendingOwner[c]);
    }

    /// @notice Moves ENS names to their new rulers. Conquest only records the new owner (cheap, never
    /// blocks a turn); anyone can then settle the names. The game runner calls this after every turn.
    function sync(uint16[] calldata cs) external {
        for (uint256 i; i < cs.length; i++) {
            uint16 c = cs[i];
            address want = pendingOwner[c];
            if (want == address(0)) continue;
            pendingOwner[c] = address(0);
            string memory label = countryLabel[c];
            uint256 lh = uint256(keccak256(bytes(label)));
            try registry.unregister(lh) {} catch {}
            _register(label, want);
            emit NameMoved(c, want);
        }
    }

    function _register(string memory label, address owner) internal {
        registry.register(label, owner, address(0), resolver, 0, expiry);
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
        custom[e][key] = value;
        emit OrdersSet(e, key, value);
    }

    function _isLive(string calldata key) internal pure returns (bool) {
        bytes32 k = keccak256(bytes(key));
        return k == keccak256("owner") || k == keccak256("troops") || k == keccak256("resource") || k == keccak256("tier")
            || k == keccak256("level") || k == keccak256("output") || k == keccak256("description") || k == keccak256("countries")
            || k == keccak256("income") || k == keccak256("color") || k == keccak256("upgradeCost") || k == keccak256("coastal");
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
