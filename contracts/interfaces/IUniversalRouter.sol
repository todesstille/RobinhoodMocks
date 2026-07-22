// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

interface IUniversalRouter {
    function execute(bytes calldata commands, bytes[] calldata inputs, uint256 deadline)
        external
        payable;

    function V3_POSITION_MANAGER() external view returns (address);

    function V4_POSITION_MANAGER() external view returns (address);

    function SPOKE_POOL() external view returns (address);

    function poolManager() external view returns (address);

    function msgSender() external view returns (address);

    function noncesUsed(address user, bytes32 nonce) external view returns (bool);

    function eip712Domain()
        external
        view
        returns (
            bytes1 fields,
            string memory name,
            string memory version,
            uint256 chainId,
            address verifyingContract,
            bytes32 salt,
            uint256[] memory extensions
        );
}
