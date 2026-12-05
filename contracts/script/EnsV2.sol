// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

interface IETHRegistrar {
    function makeCommitment(string calldata label, address owner, bytes32 secret, address subregistry, address resolver, uint64 duration, bytes32 referrer)
        external
        pure
        returns (bytes32);
    function commit(bytes32 commitment) external;
    function register(string calldata label, address owner, bytes32 secret, address subregistry, address resolver, uint64 duration, address paymentToken, bytes32 referrer)
        external
        returns (uint256);
    function getRegisterPrice(string calldata label, uint64 duration, address paymentToken) external view returns (uint256, uint256);
    function isAvailable(string calldata label) external view returns (bool);
}

interface IEthRegistry {
    function getExpiry(uint256 anyId) external view returns (uint64);
    function setSubregistry(uint256 anyId, address registry) external;
    function setResolver(uint256 anyId, address resolver) external;
}

interface IMockUSDC {
    function mint(address to, uint256 amount) external;
    function approve(address spender, uint256 amount) external returns (bool);
}

interface IVerifiableFactory {
    function deployProxy(address implementation, uint256 salt, bytes calldata data) external returns (address);
}

interface IUserRegistry {
    struct Grant {
        address account;
        uint256 roleBitmap;
    }

    function initialize(Grant[] calldata grants) external;
    function setParent(address parent, string calldata label) external;
}

interface IUniversalResolver {
    function resolve(bytes calldata name, bytes calldata data) external view returns (bytes memory, address);
}

/// @notice ENSv2 Sepolia addresses (docs.ens.domains/learn/deployments) and helpers.
library EnsV2 {
    IETHRegistrar internal constant REGISTRAR = IETHRegistrar(0xf633e7FC17e2bbE0D0965D18ec1821dcB754a3d3);
    IEthRegistry internal constant ETH_REGISTRY = IEthRegistry(0xD4eBcbBdF463C9c45784603Db0dDD499BC44A8B4);
    IVerifiableFactory internal constant FACTORY = IVerifiableFactory(0xDa70306C98E97eCe36F997a21368e53298572991);
    address internal constant USER_REGISTRY_IMPL = 0x0822d199699f0a9D378617817a1439663234a126;
    IMockUSDC internal constant USDC = IMockUSDC(0x240b0316Df57887DBBE58b586508b19e633a14aa);
    IUniversalResolver internal constant UR = IUniversalResolver(0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe);

    uint256 internal constant ROLE_REGISTRAR = 1 << 0;
    uint256 internal constant ROLE_SET_PARENT = 1 << 8;
    uint256 internal constant ROLE_UNREGISTER = 1 << 12;
    uint256 internal constant ROLE_RENEW = 1 << 16;
    uint256 internal constant ROLE_SET_SUBREGISTRY = 1 << 20;
    uint256 internal constant ROLE_SET_RESOLVER = 1 << 24;

    function commit(string memory label, address owner, bytes32 secret, uint64 dur) internal {
        REGISTRAR.commit(REGISTRAR.makeCommitment(label, owner, secret, address(0), address(0), dur, bytes32(0)));
    }

    function register(string memory label, address owner, bytes32 secret, uint64 dur, address payer) internal {
        (uint256 base, uint256 premium) = REGISTRAR.getRegisterPrice(label, dur, address(USDC));
        USDC.mint(payer, base + premium);
        USDC.approve(address(REGISTRAR), base + premium);
        REGISTRAR.register(label, owner, secret, address(0), address(0), dur, address(USDC), bytes32(0));
    }

    /// @notice Deploys a UserRegistry proxy for the subnames. The game's ENS contract may register,
    /// unregister and renew; the owner keeps every role and its admin.
    function deployUserRegistry(address gameEns, address owner, uint256 salt) internal returns (address reg) {
        uint256 ops = ROLE_REGISTRAR | ROLE_UNREGISTER | ROLE_RENEW;
        uint256 all = ops | ROLE_SET_PARENT | ROLE_SET_SUBREGISTRY | ROLE_SET_RESOLVER;
        IUserRegistry.Grant[] memory g = new IUserRegistry.Grant[](2);
        g[0] = IUserRegistry.Grant(owner, all | (all << 128));
        g[1] = IUserRegistry.Grant(gameEns, ops);
        reg = FACTORY.deployProxy(USER_REGISTRY_IMPL, salt, abi.encodeCall(IUserRegistry.initialize, (g)));
    }
}
