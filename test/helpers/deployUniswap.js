const hre = require("hardhat");
const fixture = require("./robinhoodUniswap.fixture.json");

const { AbiCoder, getAddress, keccak256, toBeHex, zeroPadValue } = hre.ethers;

const IMPLEMENTATION_SLOT =
  "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc";
const ADMIN_SLOT =
  "0xb53127684a568b3173ae13b9f8a6016e243e63b6e8ee1178d6a717850b5d6103";

const UNISWAP_OWNER = "0x2BAD8182C09F50c8318d769245beA52C32Be46CD";
const WETH_PROXY_ADMIN = "0xA3aCd31AFB851b4eb9DAd00f5204C01D924267df";
const TOKEN_DESCRIPTOR_PROXY_ADMIN = "0x89473D1ff90a8cF9A81388e1c6e5aD393Ff0E894";
const V4_POSITION_DESCRIPTOR_PROXY_ADMIN =
  "0x525B4Bd46D3A33F16Ac815B4a303B3110fb9d10B";
const WETH_L2_GATEWAY = "0x1D187C3E2dA52D72BC9C41e3AbA0fdFa6a7bF055";
const WETH_L1_ADDRESS = "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2";

const ADDRESSES = Object.fromEntries(
  Object.entries(fixture.addresses).map(([name, address]) => [name, getAddress(address)]),
);

function word(value) {
  return toBeHex(value, 32);
}

function addressWord(address) {
  return zeroPadValue(address, 32);
}

function mappingSlot(keyType, key, slot) {
  return keccak256(AbiCoder.defaultAbiCoder().encode([keyType, "uint256"], [key, slot]));
}

async function setCode(name) {
  await hre.ethers.provider.send("hardhat_setCode", [
    ADDRESSES[name],
    fixture.bytecode[name],
  ]);
}

async function setStorage(address, slot, value) {
  await hre.ethers.provider.send("hardhat_setStorageAt", [address, slot, value]);
}

async function deployUniswap() {
  for (const name of Object.keys(fixture.bytecode)) {
    await setCode(name);
  }

  // EIP-1967 proxy wiring. The production admins are retained so local test
  // signers always reach the implementations through the transparent proxies.
  await setStorage(
    ADDRESSES.weth,
    IMPLEMENTATION_SLOT,
    addressWord(ADDRESSES.wethImplementation),
  );
  await setStorage(ADDRESSES.weth, ADMIN_SLOT, addressWord(WETH_PROXY_ADMIN));
  await setStorage(
    ADDRESSES.tokenDescriptor,
    IMPLEMENTATION_SLOT,
    addressWord(ADDRESSES.tokenDescriptorImplementation),
  );
  await setStorage(
    ADDRESSES.tokenDescriptor,
    ADMIN_SLOT,
    addressWord(TOKEN_DESCRIPTOR_PROXY_ADMIN),
  );
  await setStorage(
    ADDRESSES.uniswapV4PositionDescriptor,
    IMPLEMENTATION_SLOT,
    addressWord(ADDRESSES.uniswapV4PositionDescriptorImplementation),
  );
  await setStorage(
    ADDRESSES.uniswapV4PositionDescriptor,
    ADMIN_SLOT,
    addressWord(V4_POSITION_DESCRIPTOR_PROXY_ADMIN),
  );

  // Uniswap V2 constructor state. Pairs and allPairs remain intentionally empty.
  await setStorage(ADDRESSES.uniswapV2Factory, word(1), addressWord(UNISWAP_OWNER));

  // Uniswap V3 factory constructor state. The pool deployer Parameters struct
  // occupies slots 0..2, owner is slot 3, and feeAmountTickSpacing is slot 4.
  await setStorage(ADDRESSES.uniswapV3Factory, word(3), addressWord(UNISWAP_OWNER));
  for (const [fee, tickSpacing] of [
    [100, 1],
    [500, 10],
    [3000, 60],
    [10000, 200],
  ]) {
    await setStorage(
      ADDRESSES.uniswapV3Factory,
      mappingSlot("uint24", fee, 4),
      word(tickSpacing),
    );
  }

  // OpenZeppelin ERC721 constructor strings used by the Robinhood NFPM.
  await setStorage(
    ADDRESSES.nonfungiblePositionManager,
    word(6),
    "0x556e697377617020563320506f736974696f6e73204e46542d56310000000036",
  );
  await setStorage(
    ADDRESSES.nonfungiblePositionManager,
    word(7),
    "0x554e492d56332d504f5300000000000000000000000000000000000000000014",
  );
  // _nextId (uint176) and _nextPoolId (uint80) are packed into slot 13.
  await setStorage(
    ADDRESSES.nonfungiblePositionManager,
    word(13),
    word((1n << 176n) | 1n),
  );

  // SwapRouter02 uses this sentinel for exact-output swaps.
  await setStorage(ADDRESSES.swapRouter02, word(0), word(hre.ethers.MaxUint256));

  // Uniswap V4 PoolManager constructor state. All pools, protocol fees and
  // ERC6909 claims intentionally start empty; transient lock/delta state must
  // also remain untouched and is reset by the EVM after every transaction.
  await setStorage(ADDRESSES.uniswapV4PoolManager, word(0), addressWord(UNISWAP_OWNER));

  // Solmate ERC721 metadata and the clean constructor value of nextTokenId for
  // the V4 PositionManager. Owners, balances, approvals, nonces, subscribers,
  // positions and pool-key mappings remain empty.
  await setStorage(
    ADDRESSES.uniswapV4PositionManager,
    word(0),
    "0x556e697377617020763420506f736974696f6e73204e46540000000000000030",
  );
  await setStorage(
    ADDRESSES.uniswapV4PositionManager,
    word(1),
    "0x554e492d56342d504f534d000000000000000000000000000000000000000016",
  );
  await setStorage(ADDRESSES.uniswapV4PositionManager, word(8), word(1));

  // Recreate aeWETH initializer state directly. This keeps deployUniswap()
  // idempotent and avoids sending initialize() through the injected proxy.
  // Balances (slot 51), allowances (slot 52), nonces and total supply (slot 53)
  // remain clean.
  await setStorage(ADDRESSES.weth, word(0), word(1));
  await setStorage(
    ADDRESSES.weth,
    word(54),
    "0x5745544800000000000000000000000000000000000000000000000000000008",
  );
  await setStorage(
    ADDRESSES.weth,
    word(55),
    "0x5745544800000000000000000000000000000000000000000000000000000008",
  );
  await setStorage(ADDRESSES.weth, word(56), word(18));
  await setStorage(
    ADDRESSES.weth,
    word(101),
    keccak256(hre.ethers.toUtf8Bytes("WETH")),
  );
  await setStorage(
    ADDRESSES.weth,
    word(102),
    keccak256(hre.ethers.toUtf8Bytes("1")),
  );
  await setStorage(ADDRESSES.weth, word(204), addressWord(WETH_L2_GATEWAY));
  await setStorage(ADDRESSES.weth, word(205), addressWord(WETH_L1_ADDRESS));
}

module.exports = {
  ADDRESSES,
  CODE_HASHES: fixture.codeHashes,
  REFERENCE: fixture.reference,
  UNISWAP_OWNER,
  WETH_L1_ADDRESS,
  WETH_L2_GATEWAY,
  deployUniswap,
};
