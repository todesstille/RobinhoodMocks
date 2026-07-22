// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

interface IUniswapV4PositionManager {
    struct PoolKey {
        address currency0;
        address currency1;
        uint24 fee;
        int24 tickSpacing;
        address hooks;
    }

    function DOMAIN_SEPARATOR() external view returns (bytes32);

    function WETH9() external view returns (address);

    function balanceOf(address owner) external view returns (uint256);

    function getPoolAndPositionInfo(uint256 tokenId)
        external
        view
        returns (PoolKey memory poolKey, uint256 info);

    function getPositionLiquidity(uint256 tokenId) external view returns (uint128 liquidity);

    function initializePool(PoolKey calldata key, uint160 sqrtPriceX96)
        external
        payable
        returns (int24 tick);

    function modifyLiquidities(bytes calldata unlockData, uint256 deadline) external payable;

    function name() external view returns (string memory);

    function nextTokenId() external view returns (uint256);

    function nonces(address owner, uint256 word) external view returns (uint256 bitmap);

    function ownerOf(uint256 tokenId) external view returns (address owner);

    function permit2() external view returns (address);

    function poolManager() external view returns (address);

    function positionInfo(uint256 tokenId) external view returns (uint256 info);

    function symbol() external view returns (string memory);

    function tokenDescriptor() external view returns (address);

    function tokenURI(uint256 tokenId) external view returns (string memory);

    function transferFrom(address from, address to, uint256 tokenId) external;

    function unsubscribeGasLimit() external view returns (uint256);
}
