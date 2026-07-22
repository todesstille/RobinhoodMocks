// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

interface IUniswapV4PositionDescriptor {
    function poolManager() external view returns (address);

    function wrappedNative() external view returns (address);

    function nativeCurrencyLabel() external view returns (string memory);

    function currencyRatioPriority(address currency) external view returns (int256);

    function flipRatio(address currency0, address currency1) external view returns (bool);

    function tokenURI(address positionManager, uint256 tokenId)
        external
        view
        returns (string memory);
}
