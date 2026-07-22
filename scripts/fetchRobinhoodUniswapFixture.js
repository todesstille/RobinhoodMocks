const fs = require("node:fs");
const path = require("node:path");
const { keccak256 } = require("ethers");

const RPC_URL = process.env.ROBINHOOD_RPC_URL || "https://rpc.mainnet.chain.robinhood.com";
const REFERENCE_BLOCK = 16_337_989;

const addresses = {
  uniswapV2Factory: "0x8bceaa40b9acdfaedf85adf4ff01f5ad6517937f",
  uniswapV2Router02: "0x89e5db8b5aa49aa85ac63f691524311aeb649eba",
  uniswapV3Factory: "0x1f7d7550b1b028f7571e69a784071f0205fd2efa",
  nonfungiblePositionManager: "0x73991a25c818bf1f1128deaab1492d45638de0d3",
  swapRouter02: "0xcaf681a66d020601342297493863e78c959e5cb2",
  quoterV2: "0x33e885ed0ec9bf04ecfb19341582aadcb4c8a9e7",
  weth: "0x0bd7d308f8e1639fab988df18a8011f41eacad73",
  wethImplementation: "0xc6b81b429797e0f555440b70cd99e032d7ae947e",
  tokenDescriptor: "0x6f84dae9c064ff453e5c8af51efb819f8f610225",
  tokenDescriptorImplementation: "0x2bb4e3af3f07353a3e3c91126bd30654abf03369",
  nftDescriptorLibrary: "0x2e9d45bb7b30549f5216813ada9a6b7982c5b3ed",
  permit2: "0x000000000022d473030f116ddee9f6b43ac78ba3",
  universalRouter: "0x8876789976decbfcbbbe364623c63652db8c0904",
  uniswapV4PoolManager: "0x8366a39cc670b4001a1121b8f6a443a643e40951",
  uniswapV4StateView: "0xf3334192d15450cdd385c8b70e03f9a6bd9e673b",
  uniswapV4PositionDescriptor: "0x9639443158e8c5efa35bd45287bf2effd3d8dc06",
  uniswapV4PositionDescriptorImplementation: "0xc1514adf9caed7ab2cf2dd7b3225761df61f03a8",
  uniswapV4PositionManager: "0x58daec3116aae6d93017baaea7749052e8a04fa7",
  uniswapV4Quoter: "0x8dc178efb8111bb0973dd9d722ebeff267c98f94",
  uniswapV4ReservesLens: "0x0000001b173c3bbf3984d417d8614e3eed34865b",
};

async function rpc(method, params) {
  const response = await fetch(RPC_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });

  if (!response.ok) {
    throw new Error(`Robinhood RPC returned HTTP ${response.status}`);
  }

  const payload = await response.json();
  if (payload.error) {
    throw new Error(`${method} failed: ${payload.error.message}`);
  }
  return payload.result;
}

async function main() {
  const chainId = await rpc("eth_chainId", []);
  if (chainId !== "0x1237") {
    throw new Error(`Expected Robinhood Chain ID 4663, received ${chainId}`);
  }

  const blockTag = `0x${REFERENCE_BLOCK.toString(16)}`;
  const bytecodeEntries = await Promise.all(
    Object.entries(addresses).map(async ([name, address]) => {
      const code = await rpc("eth_getCode", [address, blockTag]);
      if (code === "0x") {
        throw new Error(`No bytecode for ${name} at ${address}`);
      }
      return [name, code];
    }),
  );

  const bytecode = Object.fromEntries(bytecodeEntries);
  const codeHashes = Object.fromEntries(
    Object.entries(bytecode).map(([name, code]) => [name, keccak256(code)]),
  );

  const fixture = {
    reference: {
      chainId: 4663,
      blockNumber: REFERENCE_BLOCK,
      blockTag,
      rpcUsedForGeneration: "Robinhood Chain public mainnet RPC",
      addressSources: [
        "https://developers.uniswap.org/docs/protocols/v2/deployments",
        "https://developers.uniswap.org/docs/protocols/v3/deployments/v3-robinhood-chain-deployments",
        "https://developers.uniswap.org/docs/protocols/v4/deployments",
        "https://docs.robinhood.com/chain/contracts/",
      ],
    },
    addresses,
    codeHashes,
    bytecode,
  };

  const target = path.join(__dirname, "..", "test", "helpers", "robinhoodUniswap.fixture.json");
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, `${JSON.stringify(fixture, null, 2)}\n`);
  console.log(`Wrote ${target}`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
