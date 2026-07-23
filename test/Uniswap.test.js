const { expect } = require("chai");
const hre = require("hardhat");
const { takeSnapshot } = require("@nomicfoundation/hardhat-network-helpers");
const {
  ADDRESSES,
  CODE_HASHES,
  UNISWAP_OWNER,
  WETH_L1_ADDRESS,
  WETH_L2_GATEWAY,
  deployUniswap,
} = require("./helpers/deployUniswap");

const Q96 = 1n << 96n;
const DEADLINE = hre.ethers.MaxUint256;
const MAX_UINT128 = (1n << 128n) - 1n;
const EIP1967_IMPLEMENTATION_SLOT =
  "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc";
const EIP1967_ADMIN_SLOT =
  "0xb53127684a568b3173ae13b9f8a6016e243e63b6e8ee1178d6a717850b5d6103";
const V4_POSITION_DESCRIPTOR_PROXY_ADMIN = hre.ethers.getAddress(
  "0x525b4bd46d3a33f16ac815b4a303b3110fb9d10b",
);
const UNIVERSAL_ROUTER_COMMANDS = {
  V3_SWAP_EXACT_IN: "0x00",
  V3_SWAP_EXACT_OUT: "0x01",
  V2_SWAP_EXACT_IN: "0x08",
  V2_SWAP_EXACT_OUT: "0x09",
  WRAP_ETH: "0x0b",
  UNWRAP_WETH: "0x0c",
  V4_SWAP: "0x10",
};
const V4_ROUTER_ACTIONS = {
  SWAP_EXACT_IN_SINGLE: "0x06",
  SWAP_EXACT_IN: "0x07",
  SWAP_EXACT_OUT_SINGLE: "0x08",
  SWAP_EXACT_OUT: "0x09",
  SETTLE_ALL: "0x0c",
  TAKE_ALL: "0x0f",
};
const V4_POSITION_MANAGER_ACTIONS = {
  DECREASE_LIQUIDITY: "0x01",
  MINT_POSITION: "0x02",
  BURN_POSITION: "0x03",
  SETTLE_PAIR: "0x0d",
  TAKE_PAIR: "0x11",
};
const V4_POOL_MANAGER = hre.ethers.getAddress(
  "0x8366a39cc670b4001a1121b8f6a443a643e40951",
);
const V4_POSITION_MANAGER = hre.ethers.getAddress(
  "0x58daec3116aae6d93017baaea7749052e8a04fa7",
);
const SPOKE_POOL = hre.ethers.getAddress("0x7332d11bd10d18a04b119cd4671a96f3148002c4");

describe("Robinhood Uniswap offline mock", function () {
  let admin;
  let spender;
  let factoryV2;
  let routerV2;
  let factoryV3;
  let nfpm;
  let swapRouter;
  let quoterV2;
  let weth;
  let permit2;
  let universalRouter;
  let poolManagerV4;
  let stateViewV4;
  let positionDescriptorV4;
  let positionManagerV4;
  let quoterV4;
  let reservesLensV4;
  let snapshot;
  let token0;
  let token1;

  before(async function () {
    [admin, spender] = await hre.ethers.getSigners();
    await deployUniswap();

    factoryV2 = await hre.ethers.getContractAt("IUniswapV2Factory", ADDRESSES.uniswapV2Factory);
    routerV2 = await hre.ethers.getContractAt("IUniswapV2Router02", ADDRESSES.uniswapV2Router02);
    factoryV3 = await hre.ethers.getContractAt("IUniswapV3Factory", ADDRESSES.uniswapV3Factory);
    nfpm = await hre.ethers.getContractAt(
      "INonfungiblePositionManager",
      ADDRESSES.nonfungiblePositionManager,
    );
    swapRouter = await hre.ethers.getContractAt("ISwapRouter02", ADDRESSES.swapRouter02);
    quoterV2 = await hre.ethers.getContractAt("IQuoterV2", ADDRESSES.quoterV2);
    weth = await hre.ethers.getContractAt("IWETH", ADDRESSES.weth);
    permit2 = await hre.ethers.getContractAt("IPermit2", ADDRESSES.permit2);
    universalRouter = await hre.ethers.getContractAt(
      "IUniversalRouter",
      ADDRESSES.universalRouter,
    );
    poolManagerV4 = await hre.ethers.getContractAt(
      "IUniswapV4PoolManager",
      ADDRESSES.uniswapV4PoolManager,
    );
    stateViewV4 = await hre.ethers.getContractAt(
      "IUniswapV4StateView",
      ADDRESSES.uniswapV4StateView,
    );
    positionDescriptorV4 = await hre.ethers.getContractAt(
      "IUniswapV4PositionDescriptor",
      ADDRESSES.uniswapV4PositionDescriptor,
    );
    positionManagerV4 = await hre.ethers.getContractAt(
      "IUniswapV4PositionManager",
      ADDRESSES.uniswapV4PositionManager,
    );
    quoterV4 = await hre.ethers.getContractAt(
      "IUniswapV4Quoter",
      ADDRESSES.uniswapV4Quoter,
    );
    reservesLensV4 = await hre.ethers.getContractAt(
      "IUniswapV4ReservesLens",
      ADDRESSES.uniswapV4ReservesLens,
    );
  });

  beforeEach(async function () {
    snapshot = await takeSnapshot();

    const Token = await hre.ethers.getContractFactory("MockToken");
    const first = await Token.deploy("Mock Token A", "MTA", hre.ethers.parseEther("10"));
    const second = await Token.deploy("Mock Token B", "MTB", hre.ethers.parseEther("10"));
    await Promise.all([first.waitForDeployment(), second.waitForDeployment()]);

    [token0, token1] =
      first.target.toLowerCase() < second.target.toLowerCase()
        ? [first, second]
        : [second, first];
  });

  afterEach(async function () {
    await snapshot.restore();
  });

  function sortTokens(first, second) {
    return first.target.toLowerCase() < second.target.toLowerCase()
      ? [first, second]
      : [second, first];
  }

  async function deployRouteToken() {
    const Token = await hre.ethers.getContractFactory("MockToken");
    const token = await Token.deploy(
      "Mock Route Token",
      "MRT",
      hre.ethers.parseEther("10"),
    );
    await token.waitForDeployment();
    return token;
  }

  async function mintV3PositionFor(
    firstToken,
    secondToken,
    liquidityAmount = hre.ethers.parseEther("2"),
  ) {
    const [currency0, currency1] = sortTokens(firstToken, secondToken);
    const fee = 3000;
    const poolAddress = await factoryV3.createPool.staticCall(
      currency0.target,
      currency1.target,
      fee,
    );
    await factoryV3.createPool(currency0.target, currency1.target, fee);

    const pool = await hre.ethers.getContractAt("IUniswapV3Pool", poolAddress);
    await pool.initialize(Q96);

    await currency0.approve(nfpm.target, liquidityAmount);
    await currency1.approve(nfpm.target, liquidityAmount);
    const mintParams = {
      token0: currency0.target,
      token1: currency1.target,
      fee,
      tickLower: -887220,
      tickUpper: 887220,
      amount0Desired: liquidityAmount,
      amount1Desired: liquidityAmount,
      amount0Min: 0,
      amount1Min: 0,
      recipient: admin.address,
      deadline: DEADLINE,
    };
    const mintResult = await nfpm.mint.staticCall(mintParams);
    await nfpm.mint(mintParams);

    return { currency0, currency1, fee, mintParams, mintResult, pool, poolAddress };
  }

  async function mintV3Position(liquidityAmount = hre.ethers.parseEther("2")) {
    return mintV3PositionFor(token0, token1, liquidityAmount);
  }

  async function addV2LiquidityFor(
    firstToken,
    secondToken,
    liquidityAmount = hre.ethers.parseEther("2"),
  ) {
    await firstToken.approve(routerV2.target, liquidityAmount);
    await secondToken.approve(routerV2.target, liquidityAmount);
    await routerV2.addLiquidity(
      firstToken.target,
      secondToken.target,
      liquidityAmount,
      liquidityAmount,
      0,
      0,
      admin.address,
      DEADLINE,
    );

    const pairAddress = await factoryV2.getPair(firstToken.target, secondToken.target);
    const pair = await hre.ethers.getContractAt("IUniswapV2Pair", pairAddress);
    return { liquidityAmount, pair, pairAddress };
  }

  async function addV2Liquidity(liquidityAmount = hre.ethers.parseEther("2")) {
    return addV2LiquidityFor(token0, token1, liquidityAmount);
  }

  async function approvePermit2Spender(token, spenderAddress, amount) {
    const block = await hre.ethers.provider.getBlock("latest");
    const expiration = BigInt(block.timestamp + 3600);
    await token.approve(permit2.target, amount);
    await permit2.approve(token.target, spenderAddress, amount, expiration);
  }

  async function approveUniversalRouter(token, amount) {
    await approvePermit2Spender(token, universalRouter.target, amount);
  }

  function encodeV2Swap(recipient, amount, limit, path) {
    return hre.ethers.AbiCoder.defaultAbiCoder().encode(
      ["address", "uint256", "uint256", "address[]", "bool", "uint256[]"],
      [recipient, amount, limit, path, true, []],
    );
  }

  function encodeV3Swap(recipient, amount, limit, path) {
    return hre.ethers.AbiCoder.defaultAbiCoder().encode(
      ["address", "uint256", "uint256", "bytes", "bool", "uint256[]"],
      [recipient, amount, limit, path, true, []],
    );
  }

  function encodeV4UniversalRouterSwap({
    action,
    key,
    zeroForOne,
    amount,
    limit,
    inputCurrency,
    inputMaximum,
    outputCurrency,
    outputMinimum,
  }) {
    const swapParams = hre.ethers.AbiCoder.defaultAbiCoder().encode(
      [
        "tuple(tuple(address currency0,address currency1,uint24 fee,int24 tickSpacing,address hooks) poolKey,bool zeroForOne,uint128 amount,uint128 limit,uint256 minHopPriceX36,bytes hookData)",
      ],
      [[key, zeroForOne, amount, limit, 0, "0x"]],
    );
    const settleParams = hre.ethers.AbiCoder.defaultAbiCoder().encode(
      ["address", "uint256"],
      [inputCurrency, inputMaximum],
    );
    const takeParams = hre.ethers.AbiCoder.defaultAbiCoder().encode(
      ["address", "uint256"],
      [outputCurrency, outputMinimum],
    );
    const actions = `${action}${V4_ROUTER_ACTIONS.SETTLE_ALL.slice(2)}${V4_ROUTER_ACTIONS.TAKE_ALL.slice(2)}`;
    return hre.ethers.AbiCoder.defaultAbiCoder().encode(
      ["bytes", "bytes[]"],
      [actions, [swapParams, settleParams, takeParams]],
    );
  }

  function encodeV4UniversalRouterMultihopSwap({
    action,
    exactCurrency,
    path,
    amount,
    limit,
    inputCurrency,
    inputMaximum,
    outputCurrency,
    outputMinimum,
  }) {
    const tupleType =
      "tuple(address exactCurrency,tuple(address intermediateCurrency,uint24 fee,int24 tickSpacing,address hooks,bytes hookData)[] path,uint256[] minHopPriceX36,uint128 amount,uint128 limit)";
    const swapParams = hre.ethers.AbiCoder.defaultAbiCoder().encode(
      [tupleType],
      [[exactCurrency, path, [], amount, limit]],
    );
    const settleParams = hre.ethers.AbiCoder.defaultAbiCoder().encode(
      ["address", "uint256"],
      [inputCurrency, inputMaximum],
    );
    const takeParams = hre.ethers.AbiCoder.defaultAbiCoder().encode(
      ["address", "uint256"],
      [outputCurrency, outputMinimum],
    );
    const actions = `${action}${V4_ROUTER_ACTIONS.SETTLE_ALL.slice(2)}${V4_ROUTER_ACTIONS.TAKE_ALL.slice(2)}`;
    return hre.ethers.AbiCoder.defaultAbiCoder().encode(
      ["bytes", "bytes[]"],
      [actions, [swapParams, settleParams, takeParams]],
    );
  }

  function v4PoolKeyFor(firstToken, secondToken) {
    const [currency0, currency1] = sortTokens(firstToken, secondToken);
    return {
      currency0: currency0.target,
      currency1: currency1.target,
      fee: 3000,
      tickSpacing: 60,
      hooks: hre.ethers.ZeroAddress,
    };
  }

  function v4PoolKey() {
    return v4PoolKeyFor(token0, token1);
  }

  function v4PathKey(intermediateCurrency) {
    return {
      intermediateCurrency,
      fee: 3000,
      tickSpacing: 60,
      hooks: hre.ethers.ZeroAddress,
      hookData: "0x",
    };
  }

  function v4PoolId(key) {
    return hre.ethers.keccak256(
      hre.ethers.AbiCoder.defaultAbiCoder().encode(
        [
          "tuple(address currency0,address currency1,uint24 fee,int24 tickSpacing,address hooks)",
        ],
        [key],
      ),
    );
  }

  async function initializeV4PoolFor(firstToken, secondToken) {
    const key = v4PoolKeyFor(firstToken, secondToken);
    const poolId = v4PoolId(key);
    await positionManagerV4.initializePool(key, Q96);
    return { key, poolId };
  }

  async function initializeV4Pool() {
    return initializeV4PoolFor(token0, token1);
  }

  async function mintV4PositionFor(
    firstToken,
    secondToken,
    liquidityDelta = hre.ethers.parseEther("2"),
  ) {
    const [currency0, currency1] = sortTokens(firstToken, secondToken);
    const { key, poolId } = await initializeV4PoolFor(firstToken, secondToken);
    const amount0Max = hre.ethers.parseEther("3");
    const amount1Max = hre.ethers.parseEther("3");
    await approvePermit2Spender(currency0, positionManagerV4.target, amount0Max);
    await approvePermit2Spender(currency1, positionManagerV4.target, amount1Max);
    const params = {
      tickLower: -887220,
      tickUpper: 887220,
      liquidityDelta,
      salt: hre.ethers.ZeroHash,
    };
    const tokenId = await positionManagerV4.nextTokenId();
    const mintParams = hre.ethers.AbiCoder.defaultAbiCoder().encode(
      [
        "tuple(address currency0,address currency1,uint24 fee,int24 tickSpacing,address hooks)",
        "int24",
        "int24",
        "uint256",
        "uint128",
        "uint128",
        "address",
        "bytes",
      ],
      [
        key,
        params.tickLower,
        params.tickUpper,
        liquidityDelta,
        amount0Max,
        amount1Max,
        admin.address,
        "0x",
      ],
    );
    const settlePairParams = hre.ethers.AbiCoder.defaultAbiCoder().encode(
      ["address", "address"],
      [key.currency0, key.currency1],
    );
    const actions = `${V4_POSITION_MANAGER_ACTIONS.MINT_POSITION}${V4_POSITION_MANAGER_ACTIONS.SETTLE_PAIR.slice(2)}`;
    const unlockData = hre.ethers.AbiCoder.defaultAbiCoder().encode(
      ["bytes", "bytes[]"],
      [actions, [mintParams, settlePairParams]],
    );
    await positionManagerV4.modifyLiquidities(unlockData, DEADLINE);
    return { key, liquidityDelta, params, poolId, tokenId };
  }

  async function mintV4Position(liquidityDelta = hre.ethers.parseEther("2")) {
    return mintV4PositionFor(token0, token1, liquidityDelta);
  }

  it("injects the pinned Robinhood runtime bytecode", async function () {
    for (const [name, address] of Object.entries(ADDRESSES)) {
      const code = await hre.ethers.provider.getCode(address);
      expect(code, `${name} has no code`).not.to.equal("0x");
      expect(hre.ethers.keccak256(code), `${name} code hash`).to.equal(CODE_HASHES[name]);
    }
    expect((await hre.ethers.provider.getNetwork()).chainId).to.equal(4663n);
  });

  describe("canonical Robinhood WETH", function () {
    it("allows the fixture to be reinjected without calling initialize twice", async function () {
      await deployUniswap();
      expect(await weth.name()).to.equal("WETH");
      expect(await weth.symbol()).to.equal("WETH");
      expect(await weth.decimals()).to.equal(18);
      expect(await weth.l2Gateway()).to.equal(WETH_L2_GATEWAY);
      expect(await weth.l1Address()).to.equal(WETH_L1_ADDRESS);
    });

    it("has clean initialized metadata and supports wrap/unwrap", async function () {
      expect(await weth.name()).to.equal("WETH");
      expect(await weth.symbol()).to.equal("WETH");
      expect(await weth.decimals()).to.equal(18);
      expect(await weth.l2Gateway()).to.equal(WETH_L2_GATEWAY);
      expect(await weth.l1Address()).to.equal(WETH_L1_ADDRESS);
      expect(await weth.totalSupply()).to.equal(0);
      await expect(
        weth.initialize("WETH", "WETH", 18, WETH_L2_GATEWAY, WETH_L1_ADDRESS),
      ).to.be.revertedWith("ALREADY_INIT");

      const amount = hre.ethers.parseEther("1");
      await weth.deposit({ value: amount });
      expect(await weth.balanceOf(admin.address)).to.equal(amount);

      await weth.withdraw(amount);
      expect(await weth.balanceOf(admin.address)).to.equal(0);
      expect(await weth.totalSupply()).to.equal(0);
    });
  });

  describe("Permit2", function () {
    it("starts with empty user state and performs allowance transfers", async function () {
      const domainTypeHash = hre.ethers.keccak256(
        hre.ethers.toUtf8Bytes(
          "EIP712Domain(string name,uint256 chainId,address verifyingContract)",
        ),
      );
      const nameHash = hre.ethers.keccak256(hre.ethers.toUtf8Bytes("Permit2"));
      const expectedDomainSeparator = hre.ethers.keccak256(
        hre.ethers.AbiCoder.defaultAbiCoder().encode(
          ["bytes32", "bytes32", "uint256", "address"],
          [domainTypeHash, nameHash, 4663, ADDRESSES.permit2],
        ),
      );
      expect(await permit2.DOMAIN_SEPARATOR()).to.equal(expectedDomainSeparator);

      let allowance = await permit2.allowance(admin.address, token0.target, spender.address);
      expect(allowance.amount).to.equal(0);
      expect(allowance.expiration).to.equal(0);
      expect(allowance.nonce).to.equal(0);
      expect(await permit2.nonceBitmap(admin.address, 0)).to.equal(0);

      const amount = hre.ethers.parseEther("1");
      const transferAmount = hre.ethers.parseEther("0.4");
      const expiration = BigInt((await hre.ethers.provider.getBlock("latest")).timestamp + 3600);
      await token0.approve(permit2.target, amount);
      await permit2.approve(token0.target, spender.address, amount, expiration);

      allowance = await permit2.allowance(admin.address, token0.target, spender.address);
      expect(allowance.amount).to.equal(amount);
      expect(allowance.expiration).to.equal(expiration);
      expect(allowance.nonce).to.equal(0);

      await permit2
        .connect(spender)
        .transferFrom(admin.address, spender.address, transferAmount, token0.target);

      expect(await token0.balanceOf(spender.address)).to.equal(transferAmount);
      allowance = await permit2.allowance(admin.address, token0.target, spender.address);
      expect(allowance.amount).to.equal(amount - transferAmount);
      expect(allowance.expiration).to.equal(expiration);
      expect(allowance.nonce).to.equal(0);
    });
  });

  describe("Universal Router", function () {
    it("retains its immutable Robinhood wiring and starts with clean user state", async function () {
      expect(await universalRouter.V3_POSITION_MANAGER()).to.equal(
        ADDRESSES.nonfungiblePositionManager,
      );
      expect(await universalRouter.V4_POSITION_MANAGER()).to.equal(V4_POSITION_MANAGER);
      expect(await universalRouter.poolManager()).to.equal(V4_POOL_MANAGER);
      expect(await universalRouter.SPOKE_POOL()).to.equal(SPOKE_POOL);
      expect(await universalRouter.noncesUsed(admin.address, hre.ethers.ZeroHash)).to.equal(false);

      const domain = await universalRouter.eip712Domain();
      expect(domain.name).to.equal("UniversalRouter");
      expect(domain.version).to.equal("2");
      expect(domain.chainId).to.equal(4663);
      expect(domain.verifyingContract).to.equal(ADDRESSES.universalRouter);
    });

    it("wraps and unwraps ETH through its canonical WETH immutable", async function () {
      const amount = hre.ethers.parseEther("0.5");
      const wrapInput = hre.ethers.AbiCoder.defaultAbiCoder().encode(
        ["address", "uint256"],
        [universalRouter.target, amount],
      );
      const unwrapInput = hre.ethers.AbiCoder.defaultAbiCoder().encode(
        ["address", "uint256"],
        [admin.address, amount],
      );

      await universalRouter.execute(
        `${UNIVERSAL_ROUTER_COMMANDS.WRAP_ETH}${UNIVERSAL_ROUTER_COMMANDS.UNWRAP_WETH.slice(2)}`,
        [wrapInput, unwrapInput],
        DEADLINE,
        { value: amount },
      );

      expect(await weth.balanceOf(universalRouter.target)).to.equal(0);
      expect(await weth.totalSupply()).to.equal(0);
      expect(await hre.ethers.provider.getBalance(universalRouter.target)).to.equal(0);
    });

    it("executes a V2 exact-input swap paid through Permit2", async function () {
      const { liquidityAmount } = await addV2Liquidity();
      const amountIn = hre.ethers.parseEther("0.25");
      const amountInWithFee = amountIn * 997n;
      const expectedAmountOut =
        (amountInWithFee * liquidityAmount) / (liquidityAmount * 1000n + amountInWithFee);
      await approveUniversalRouter(token0, amountIn);

      const token0Before = await token0.balanceOf(admin.address);
      const token1Before = await token1.balanceOf(admin.address);
      const input = encodeV2Swap(
        admin.address,
        amountIn,
        expectedAmountOut,
        [token0.target, token1.target],
      );
      await universalRouter.execute(
        UNIVERSAL_ROUTER_COMMANDS.V2_SWAP_EXACT_IN,
        [input],
        DEADLINE,
      );

      expect(await token0.balanceOf(admin.address)).to.equal(token0Before - amountIn);
      expect(await token1.balanceOf(admin.address)).to.equal(token1Before + expectedAmountOut);
    });

    it("executes a V2 exact-output swap paid through Permit2", async function () {
      const { liquidityAmount } = await addV2Liquidity();
      const amountOut = hre.ethers.parseEther("0.1");
      const numerator = liquidityAmount * amountOut * 1000n;
      const denominator = (liquidityAmount - amountOut) * 997n;
      const expectedAmountIn = numerator / denominator + 1n;
      const amountInMaximum = hre.ethers.parseEther("0.2");
      await approveUniversalRouter(token0, amountInMaximum);

      const token0Before = await token0.balanceOf(admin.address);
      const token1Before = await token1.balanceOf(admin.address);
      const input = encodeV2Swap(
        admin.address,
        amountOut,
        amountInMaximum,
        [token0.target, token1.target],
      );
      await universalRouter.execute(
        UNIVERSAL_ROUTER_COMMANDS.V2_SWAP_EXACT_OUT,
        [input],
        DEADLINE,
      );

      expect(await token0.balanceOf(admin.address)).to.equal(token0Before - expectedAmountIn);
      expect(await token1.balanceOf(admin.address)).to.equal(token1Before + amountOut);
    });

    it("executes a V3 exact-input swap paid through Permit2", async function () {
      const { fee } = await mintV3Position();
      const amountIn = hre.ethers.parseEther("0.25");
      await approveUniversalRouter(token0, amountIn);
      const path = hre.ethers.solidityPacked(
        ["address", "uint24", "address"],
        [token0.target, fee, token1.target],
      );

      const token0Before = await token0.balanceOf(admin.address);
      const token1Before = await token1.balanceOf(admin.address);
      const input = encodeV3Swap(admin.address, amountIn, 1, path);
      await universalRouter.execute(
        UNIVERSAL_ROUTER_COMMANDS.V3_SWAP_EXACT_IN,
        [input],
        DEADLINE,
      );

      expect(await token0.balanceOf(admin.address)).to.equal(token0Before - amountIn);
      expect(await token1.balanceOf(admin.address)).to.be.gt(token1Before);
    });

    it("executes a V3 exact-output swap paid through Permit2", async function () {
      const { fee } = await mintV3Position();
      const amountOut = hre.ethers.parseEther("0.1");
      const amountInMaximum = hre.ethers.parseEther("0.5");
      await approveUniversalRouter(token0, amountInMaximum);
      const reversedPath = hre.ethers.solidityPacked(
        ["address", "uint24", "address"],
        [token1.target, fee, token0.target],
      );

      const token0Before = await token0.balanceOf(admin.address);
      const token1Before = await token1.balanceOf(admin.address);
      const input = encodeV3Swap(admin.address, amountOut, amountInMaximum, reversedPath);
      await universalRouter.execute(
        UNIVERSAL_ROUTER_COMMANDS.V3_SWAP_EXACT_OUT,
        [input],
        DEADLINE,
      );

      const amountIn = token0Before - (await token0.balanceOf(admin.address));
      expect(amountIn).to.be.gt(0);
      expect(amountIn).to.be.lte(amountInMaximum);
      expect(await token1.balanceOf(admin.address)).to.equal(token1Before + amountOut);
    });

    it("executes a V4 exact-input swap paid through Permit2", async function () {
      const { key, poolId } = await mintV4Position();
      const amountIn = hre.ethers.parseEther("0.25");
      await approveUniversalRouter(token0, amountIn);
      const input = encodeV4UniversalRouterSwap({
        action: V4_ROUTER_ACTIONS.SWAP_EXACT_IN_SINGLE,
        key,
        zeroForOne: true,
        amount: amountIn,
        limit: 1,
        inputCurrency: token0.target,
        inputMaximum: amountIn,
        outputCurrency: token1.target,
        outputMinimum: 1,
      });

      const token0Before = await token0.balanceOf(admin.address);
      const token1Before = await token1.balanceOf(admin.address);
      await universalRouter.execute(
        UNIVERSAL_ROUTER_COMMANDS.V4_SWAP,
        [input],
        DEADLINE,
      );

      expect(await token0.balanceOf(admin.address)).to.equal(token0Before - amountIn);
      expect(await token1.balanceOf(admin.address)).to.be.gt(token1Before);
      expect((await stateViewV4.getSlot0(poolId)).sqrtPriceX96).to.be.lt(Q96);
    });

    it("executes a V4 exact-output swap paid through Permit2", async function () {
      const { key } = await mintV4Position();
      const amountOut = hre.ethers.parseEther("0.1");
      const amountInMaximum = hre.ethers.parseEther("0.5");
      await approveUniversalRouter(token0, amountInMaximum);
      const input = encodeV4UniversalRouterSwap({
        action: V4_ROUTER_ACTIONS.SWAP_EXACT_OUT_SINGLE,
        key,
        zeroForOne: true,
        amount: amountOut,
        limit: amountInMaximum,
        inputCurrency: token0.target,
        inputMaximum: amountInMaximum,
        outputCurrency: token1.target,
        outputMinimum: amountOut,
      });

      const token0Before = await token0.balanceOf(admin.address);
      const token1Before = await token1.balanceOf(admin.address);
      await universalRouter.execute(
        UNIVERSAL_ROUTER_COMMANDS.V4_SWAP,
        [input],
        DEADLINE,
      );

      const amountIn = token0Before - (await token0.balanceOf(admin.address));
      expect(amountIn).to.be.gt(0);
      expect(amountIn).to.be.lte(amountInMaximum);
      expect(await token1.balanceOf(admin.address)).to.equal(token1Before + amountOut);
    });
  });

  describe("Uniswap V4 Quoter", function () {
    it("points at the injected V4 PoolManager", async function () {
      expect(await quoterV4.poolManager()).to.equal(ADDRESSES.uniswapV4PoolManager);
    });

    it("matches an executed exact-input V4 swap", async function () {
      const { key, poolId } = await mintV4Position();
      const amountIn = hre.ethers.parseEther("0.25");
      const slot0Before = await stateViewV4.getSlot0(poolId);
      const [quotedAmountOut, gasEstimate] =
        await quoterV4.quoteExactInputSingle.staticCall({
          poolKey: key,
          zeroForOne: true,
          exactAmount: amountIn,
          hookData: "0x",
        });

      expect(quotedAmountOut).to.be.gt(0);
      expect(gasEstimate).to.be.gt(0);
      expect((await stateViewV4.getSlot0(poolId)).sqrtPriceX96).to.equal(
        slot0Before.sqrtPriceX96,
      );

      await approveUniversalRouter(token0, amountIn);
      const input = encodeV4UniversalRouterSwap({
        action: V4_ROUTER_ACTIONS.SWAP_EXACT_IN_SINGLE,
        key,
        zeroForOne: true,
        amount: amountIn,
        limit: 1,
        inputCurrency: token0.target,
        inputMaximum: amountIn,
        outputCurrency: token1.target,
        outputMinimum: quotedAmountOut,
      });
      const token1Before = await token1.balanceOf(admin.address);
      await universalRouter.execute(UNIVERSAL_ROUTER_COMMANDS.V4_SWAP, [input], DEADLINE);

      expect((await token1.balanceOf(admin.address)) - token1Before).to.equal(
        quotedAmountOut,
      );
    });

    it("matches an executed exact-output V4 swap", async function () {
      const { key } = await mintV4Position();
      const amountOut = hre.ethers.parseEther("0.1");
      const [quotedAmountIn, gasEstimate] =
        await quoterV4.quoteExactOutputSingle.staticCall({
          poolKey: key,
          zeroForOne: true,
          exactAmount: amountOut,
          hookData: "0x",
        });

      expect(quotedAmountIn).to.be.gt(0);
      expect(gasEstimate).to.be.gt(0);

      await approveUniversalRouter(token0, quotedAmountIn);
      const input = encodeV4UniversalRouterSwap({
        action: V4_ROUTER_ACTIONS.SWAP_EXACT_OUT_SINGLE,
        key,
        zeroForOne: true,
        amount: amountOut,
        limit: quotedAmountIn,
        inputCurrency: token0.target,
        inputMaximum: quotedAmountIn,
        outputCurrency: token1.target,
        outputMinimum: amountOut,
      });
      const token0Before = await token0.balanceOf(admin.address);
      await universalRouter.execute(UNIVERSAL_ROUTER_COMMANDS.V4_SWAP, [input], DEADLINE);

      expect(token0Before - (await token0.balanceOf(admin.address))).to.equal(
        quotedAmountIn,
      );
    });

    it("matches an executed two-hop exact-input V4 route", async function () {
      const routeToken = await deployRouteToken();
      await mintV4PositionFor(token0, routeToken);
      await mintV4PositionFor(routeToken, token1);
      const amountIn = hre.ethers.parseEther("0.25");
      const path = [
        v4PathKey(routeToken.target),
        v4PathKey(token1.target),
      ];
      const [quotedAmountOut, gasEstimate] = await quoterV4.quoteExactInput.staticCall({
        exactCurrency: token0.target,
        path,
        exactAmount: amountIn,
      });

      expect(quotedAmountOut).to.be.gt(0);
      expect(gasEstimate).to.be.gt(0);

      await approveUniversalRouter(token0, amountIn);
      const input = encodeV4UniversalRouterMultihopSwap({
        action: V4_ROUTER_ACTIONS.SWAP_EXACT_IN,
        exactCurrency: token0.target,
        path,
        amount: amountIn,
        limit: quotedAmountOut,
        inputCurrency: token0.target,
        inputMaximum: amountIn,
        outputCurrency: token1.target,
        outputMinimum: quotedAmountOut,
      });
      const token0Before = await token0.balanceOf(admin.address);
      const routeTokenBefore = await routeToken.balanceOf(admin.address);
      const token1Before = await token1.balanceOf(admin.address);
      await universalRouter.execute(UNIVERSAL_ROUTER_COMMANDS.V4_SWAP, [input], DEADLINE);

      expect(await token0.balanceOf(admin.address)).to.equal(token0Before - amountIn);
      expect(await routeToken.balanceOf(admin.address)).to.equal(routeTokenBefore);
      expect((await token1.balanceOf(admin.address)) - token1Before).to.equal(
        quotedAmountOut,
      );
    });

    it("matches an executed two-hop exact-output V4 route", async function () {
      const routeToken = await deployRouteToken();
      await mintV4PositionFor(token0, routeToken);
      await mintV4PositionFor(routeToken, token1);
      const amountOut = hre.ethers.parseEther("0.1");
      const reversePath = [
        v4PathKey(token0.target),
        v4PathKey(routeToken.target),
      ];
      const [quotedAmountIn, gasEstimate] = await quoterV4.quoteExactOutput.staticCall({
        exactCurrency: token1.target,
        path: reversePath,
        exactAmount: amountOut,
      });

      expect(quotedAmountIn).to.be.gt(0);
      expect(gasEstimate).to.be.gt(0);

      await approveUniversalRouter(token0, quotedAmountIn);
      const input = encodeV4UniversalRouterMultihopSwap({
        action: V4_ROUTER_ACTIONS.SWAP_EXACT_OUT,
        exactCurrency: token1.target,
        path: reversePath,
        amount: amountOut,
        limit: quotedAmountIn,
        inputCurrency: token0.target,
        inputMaximum: quotedAmountIn,
        outputCurrency: token1.target,
        outputMinimum: amountOut,
      });
      const token0Before = await token0.balanceOf(admin.address);
      const routeTokenBefore = await routeToken.balanceOf(admin.address);
      const token1Before = await token1.balanceOf(admin.address);
      await universalRouter.execute(UNIVERSAL_ROUTER_COMMANDS.V4_SWAP, [input], DEADLINE);

      expect(token0Before - (await token0.balanceOf(admin.address))).to.equal(
        quotedAmountIn,
      );
      expect(await routeToken.balanceOf(admin.address)).to.equal(routeTokenBefore);
      expect((await token1.balanceOf(admin.address)) - token1Before).to.equal(amountOut);
    });
  });

  describe("Uniswap V4 ReservesLens", function () {
    it("reports the locally created pool reserves and follows a swap", async function () {
      const { key, liquidityDelta, poolId } = await mintV4Position();
      const before = await reservesLensV4.getPoolTVL(poolManagerV4.target, key);

      expect(before.coreAmount0).to.be.gt(0);
      expect(before.coreAmount1).to.be.gt(0);
      expect(before.sqrtPriceX96).to.equal(Q96);
      expect(before.tick).to.equal(0);
      expect(before.activeLiquidity).to.equal(liquidityDelta);
      expect(before.blockNumber).to.equal(await hre.ethers.provider.getBlockNumber());
      expect(before.hookReserves0).to.equal(0);
      expect(before.hookReserves1).to.equal(0);
      expect(before.hookEffective0).to.equal(0);
      expect(before.hookEffective1).to.equal(0);
      expect(before.statsProvider).to.equal(hre.ethers.ZeroAddress);
      expect(before.hookPermissions).to.equal(0);
      expect(before.hasCustomAccounting).to.equal(false);

      const amountIn = hre.ethers.parseEther("0.25");
      const [quotedAmountOut] = await quoterV4.quoteExactInputSingle.staticCall({
        poolKey: key,
        zeroForOne: true,
        exactAmount: amountIn,
        hookData: "0x",
      });
      await approveUniversalRouter(token0, amountIn);
      const input = encodeV4UniversalRouterSwap({
        action: V4_ROUTER_ACTIONS.SWAP_EXACT_IN_SINGLE,
        key,
        zeroForOne: true,
        amount: amountIn,
        limit: 1,
        inputCurrency: token0.target,
        inputMaximum: amountIn,
        outputCurrency: token1.target,
        outputMinimum: quotedAmountOut,
      });
      await universalRouter.execute(UNIVERSAL_ROUTER_COMMANDS.V4_SWAP, [input], DEADLINE);

      const after = await reservesLensV4.getPoolTVL(poolManagerV4.target, key);
      const slot0 = await stateViewV4.getSlot0(poolId);
      expect(after.coreAmount0).to.be.gt(before.coreAmount0);
      expect(after.coreAmount1).to.be.lt(before.coreAmount1);
      expect(after.sqrtPriceX96).to.equal(slot0.sqrtPriceX96);
      expect(after.tick).to.equal(slot0.tick);
      expect(after.activeLiquidity).to.equal(liquidityDelta);
    });
  });

  describe("Uniswap V4 PoolManager", function () {
    it("wires the V4 PositionDescriptor proxy with its constructor immutables", async function () {
      expect(await positionDescriptorV4.poolManager()).to.equal(
        ADDRESSES.uniswapV4PoolManager,
      );
      expect(await positionDescriptorV4.wrappedNative()).to.equal(ADDRESSES.weth);
      expect(await positionDescriptorV4.nativeCurrencyLabel()).to.equal("ETH");
      expect(await positionDescriptorV4.currencyRatioPriority(hre.ethers.ZeroAddress)).to.equal(
        await positionDescriptorV4.currencyRatioPriority(ADDRESSES.weth),
      );

      const implementationSlot = await hre.ethers.provider.getStorage(
        positionDescriptorV4.target,
        EIP1967_IMPLEMENTATION_SLOT,
      );
      const adminSlot = await hre.ethers.provider.getStorage(
        positionDescriptorV4.target,
        EIP1967_ADMIN_SLOT,
      );
      expect(hre.ethers.getAddress(hre.ethers.dataSlice(implementationSlot, 12))).to.equal(
        ADDRESSES.uniswapV4PositionDescriptorImplementation,
      );
      expect(hre.ethers.getAddress(hre.ethers.dataSlice(adminSlot, 12))).to.equal(
        V4_POSITION_DESCRIPTOR_PROXY_ADMIN,
      );
    });

    it("retains owner wiring while protocol-fee and pool state start clean", async function () {
      expect(await poolManagerV4.owner()).to.equal(UNISWAP_OWNER);
      expect(await poolManagerV4.protocolFeeController()).to.equal(hre.ethers.ZeroAddress);
      expect(await poolManagerV4.protocolFeesAccrued(hre.ethers.ZeroAddress)).to.equal(0);
      expect(await poolManagerV4.protocolFeesAccrued(ADDRESSES.weth)).to.equal(0);
      expect(await stateViewV4.poolManager()).to.equal(ADDRESSES.uniswapV4PoolManager);

      const slot0 = await stateViewV4.getSlot0(v4PoolId(v4PoolKey()));
      expect(slot0.sqrtPriceX96).to.equal(0);
      expect(slot0.tick).to.equal(0);
      expect(slot0.protocolFee).to.equal(0);
      expect(slot0.lpFee).to.equal(0);
    });

    it("recreates clean V4 PositionManager constructor state and immutables", async function () {
      expect(await positionManagerV4.name()).to.equal("Uniswap v4 Positions NFT");
      expect(await positionManagerV4.symbol()).to.equal("UNI-V4-POSM");
      expect(await positionManagerV4.nextTokenId()).to.equal(1);
      expect(await positionManagerV4.poolManager()).to.equal(ADDRESSES.uniswapV4PoolManager);
      expect(await positionManagerV4.permit2()).to.equal(ADDRESSES.permit2);
      expect(await positionManagerV4.tokenDescriptor()).to.equal(
        ADDRESSES.uniswapV4PositionDescriptor,
      );
      expect(await positionManagerV4.WETH9()).to.equal(ADDRESSES.weth);
      expect(await positionManagerV4.unsubscribeGasLimit()).to.equal(300000);
      expect(await positionManagerV4.nonces(admin.address, 0)).to.equal(0);
      expect(await positionManagerV4.positionInfo(1)).to.equal(0);

      const domainTypeHash = hre.ethers.keccak256(
        hre.ethers.toUtf8Bytes(
          "EIP712Domain(string name,uint256 chainId,address verifyingContract)",
        ),
      );
      const nameHash = hre.ethers.keccak256(
        hre.ethers.toUtf8Bytes("Uniswap v4 Positions NFT"),
      );
      const expectedDomainSeparator = hre.ethers.keccak256(
        hre.ethers.AbiCoder.defaultAbiCoder().encode(
          ["bytes32", "bytes32", "uint256", "address"],
          [domainTypeHash, nameHash, 4663, positionManagerV4.target],
        ),
      );
      expect(await positionManagerV4.DOMAIN_SEPARATOR()).to.equal(expectedDomainSeparator);
    });

    it("initializes a clean hookless pool through the singleton", async function () {
      const { key, poolId } = await initializeV4Pool();
      const slot0 = await stateViewV4.getSlot0(poolId);
      expect(slot0.sqrtPriceX96).to.equal(Q96);
      expect(slot0.tick).to.equal(0);
      expect(slot0.protocolFee).to.equal(0);
      expect(slot0.lpFee).to.equal(key.fee);
      expect(await stateViewV4.getLiquidity(poolId)).to.equal(0);

      await expect(poolManagerV4.initialize(key, Q96)).to.be.reverted;
    });

    it("requires unlock and mints then burns a canonical position NFT", async function () {
      const liquidityDelta = hre.ethers.parseEther("2");
      const params = {
        tickLower: -887220,
        tickUpper: 887220,
        liquidityDelta,
        salt: hre.ethers.ZeroHash,
      };
      await expect(poolManagerV4.modifyLiquidity(v4PoolKey(), params, "0x")).to.be.reverted;

      const token0BeforeMint = await token0.balanceOf(admin.address);
      const token1BeforeMint = await token1.balanceOf(admin.address);
      const { key, poolId, tokenId } = await mintV4Position(liquidityDelta);

      expect(await stateViewV4.getLiquidity(poolId)).to.equal(liquidityDelta);
      expect(await token0.balanceOf(admin.address)).to.be.lt(token0BeforeMint);
      expect(await token1.balanceOf(admin.address)).to.be.lt(token1BeforeMint);
      expect(await token0.balanceOf(poolManagerV4.target)).to.be.gt(0);
      expect(await token1.balanceOf(poolManagerV4.target)).to.be.gt(0);
      expect(await positionManagerV4.ownerOf(tokenId)).to.equal(admin.address);
      expect(await positionManagerV4.balanceOf(admin.address)).to.equal(1);
      expect(await positionManagerV4.nextTokenId()).to.equal(2);
      expect(await positionManagerV4.getPositionLiquidity(tokenId)).to.equal(liquidityDelta);
      const positionData = await positionManagerV4.getPoolAndPositionInfo(tokenId);
      expect(positionData.poolKey.currency0).to.equal(key.currency0);
      expect(positionData.poolKey.currency1).to.equal(key.currency1);
      expect(positionData.poolKey.fee).to.equal(key.fee);
      expect(positionData.poolKey.tickSpacing).to.equal(key.tickSpacing);
      expect(positionData.poolKey.hooks).to.equal(key.hooks);
      const position = await stateViewV4.getPositionInfo(
        poolId,
        positionManagerV4.target,
        params.tickLower,
        params.tickUpper,
        hre.ethers.zeroPadValue(hre.ethers.toBeHex(tokenId), 32),
      );
      expect(position.liquidity).to.equal(liquidityDelta);
      expect(await positionManagerV4.tokenURI(tokenId)).to.match(
        /^data:application\/json;base64/,
      );

      const token0BeforeRemoval = await token0.balanceOf(admin.address);
      const token1BeforeRemoval = await token1.balanceOf(admin.address);
      const burnParams = hre.ethers.AbiCoder.defaultAbiCoder().encode(
        ["uint256", "uint128", "uint128", "bytes"],
        [tokenId, 0, 0, "0x"],
      );
      const takePairParams = hre.ethers.AbiCoder.defaultAbiCoder().encode(
        ["address", "address", "address"],
        [key.currency0, key.currency1, admin.address],
      );
      const burnActions = `${V4_POSITION_MANAGER_ACTIONS.BURN_POSITION}${V4_POSITION_MANAGER_ACTIONS.TAKE_PAIR.slice(2)}`;
      const burnUnlockData = hre.ethers.AbiCoder.defaultAbiCoder().encode(
        ["bytes", "bytes[]"],
        [burnActions, [burnParams, takePairParams]],
      );
      await positionManagerV4.modifyLiquidities(burnUnlockData, DEADLINE);

      expect(await stateViewV4.getLiquidity(poolId)).to.equal(0);
      await expect(positionManagerV4.ownerOf(tokenId)).to.be.revertedWith("NOT_MINTED");
      expect(await positionManagerV4.balanceOf(admin.address)).to.equal(0);
      expect(await positionManagerV4.positionInfo(tokenId)).to.equal(0);
      expect(
        (
          await stateViewV4.getPositionInfo(
            poolId,
            positionManagerV4.target,
            params.tickLower,
            params.tickUpper,
            hre.ethers.zeroPadValue(hre.ethers.toBeHex(tokenId), 32),
          )
        ).liquidity,
      ).to.equal(0);
      expect(await token0.balanceOf(admin.address)).to.be.gt(token0BeforeRemoval);
      expect(await token1.balanceOf(admin.address)).to.be.gt(token1BeforeRemoval);
    });
  });

  describe("Uniswap V2", function () {
    it("retains the Robinhood factory, router and WETH wiring", async function () {
      expect(await factoryV2.feeTo()).to.equal(hre.ethers.ZeroAddress);
      expect(await factoryV2.feeToSetter()).to.equal(UNISWAP_OWNER);
      expect(await factoryV2.allPairsLength()).to.equal(0);
      expect(await routerV2.factory()).to.equal(ADDRESSES.uniswapV2Factory);
      expect(await routerV2.WETH()).to.equal(ADDRESSES.weth);
    });

    it("creates a pair, adds liquidity and swaps locally", async function () {
      const pairAddress = await factoryV2.createPair.staticCall(token0.target, token1.target);
      await factoryV2.createPair(token0.target, token1.target);

      const pair = await hre.ethers.getContractAt("IUniswapV2Pair", pairAddress);
      expect(await pair.factory()).to.equal(ADDRESSES.uniswapV2Factory);
      expect(await pair.token0()).to.equal(token0.target);
      expect(await pair.token1()).to.equal(token1.target);
      expect(await factoryV2.getPair(token0.target, token1.target)).to.equal(pairAddress);
      expect(await factoryV2.getPair(token1.target, token0.target)).to.equal(pairAddress);
      expect(await factoryV2.allPairsLength()).to.equal(1);
      await expect(factoryV2.createPair(token0.target, token1.target)).to.be.revertedWith(
        "UniswapV2: PAIR_EXISTS",
      );

      const liquidityAmount = hre.ethers.parseEther("2");
      await token0.approve(routerV2.target, liquidityAmount);
      await token1.approve(routerV2.target, liquidityAmount);
      await routerV2.addLiquidity(
        token0.target,
        token1.target,
        liquidityAmount,
        liquidityAmount,
        0,
        0,
        admin.address,
        DEADLINE,
      );

      let reserves = await pair.getReserves();
      expect(reserves.reserve0).to.equal(liquidityAmount);
      expect(reserves.reserve1).to.equal(liquidityAmount);
      expect(await pair.balanceOf(admin.address)).to.be.gt(0);

      const amountIn = hre.ethers.parseEther("0.25");
      await token0.approve(routerV2.target, amountIn);
      const quotedAmounts = await routerV2.swapExactTokensForTokens.staticCall(
        amountIn,
        0,
        [token0.target, token1.target],
        admin.address,
        DEADLINE,
      );
      const amountInWithFee = amountIn * 997n;
      const expectedAmountOut =
        (amountInWithFee * liquidityAmount) / (liquidityAmount * 1000n + amountInWithFee);
      expect(quotedAmounts[1]).to.equal(expectedAmountOut);
      const token1Before = await token1.balanceOf(admin.address);

      await routerV2.swapExactTokensForTokens(
        amountIn,
        0,
        [token0.target, token1.target],
        admin.address,
        DEADLINE,
      );

      expect(await token1.balanceOf(admin.address)).to.equal(token1Before + quotedAmounts[1]);
      reserves = await pair.getReserves();
      expect(reserves.reserve0).to.equal(liquidityAmount + amountIn);
      expect(reserves.reserve1).to.equal(liquidityAmount - quotedAmounts[1]);
    });

    it("executes quoted two-hop exact-input and exact-output routes", async function () {
      const routeToken = await deployRouteToken();
      await addV2LiquidityFor(token0, routeToken);
      await addV2LiquidityFor(routeToken, token1);
      const path = [token0.target, routeToken.target, token1.target];

      const amountIn = hre.ethers.parseEther("0.25");
      const exactInputQuote = await routerV2.getAmountsOut(amountIn, path);
      await approveUniversalRouter(token0, amountIn);
      const routeTokenBeforeExactInput = await routeToken.balanceOf(admin.address);
      const token1BeforeExactInput = await token1.balanceOf(admin.address);
      await universalRouter.execute(
        UNIVERSAL_ROUTER_COMMANDS.V2_SWAP_EXACT_IN,
        [
          encodeV2Swap(
            admin.address,
            amountIn,
            exactInputQuote[exactInputQuote.length - 1],
            path,
          ),
        ],
        DEADLINE,
      );

      expect(await routeToken.balanceOf(admin.address)).to.equal(
        routeTokenBeforeExactInput,
      );
      expect((await token1.balanceOf(admin.address)) - token1BeforeExactInput).to.equal(
        exactInputQuote[exactInputQuote.length - 1],
      );

      const amountOut = hre.ethers.parseEther("0.1");
      const exactOutputQuote = await routerV2.getAmountsIn(amountOut, path);
      const amountInMaximum = exactOutputQuote[0];
      await approveUniversalRouter(token0, amountInMaximum);
      const token0BeforeExactOutput = await token0.balanceOf(admin.address);
      const routeTokenBeforeExactOutput = await routeToken.balanceOf(admin.address);
      const token1BeforeExactOutput = await token1.balanceOf(admin.address);
      await universalRouter.execute(
        UNIVERSAL_ROUTER_COMMANDS.V2_SWAP_EXACT_OUT,
        [encodeV2Swap(admin.address, amountOut, amountInMaximum, path)],
        DEADLINE,
      );

      expect(token0BeforeExactOutput - (await token0.balanceOf(admin.address))).to.equal(
        amountInMaximum,
      );
      expect(await routeToken.balanceOf(admin.address)).to.equal(
        routeTokenBeforeExactOutput,
      );
      expect((await token1.balanceOf(admin.address)) - token1BeforeExactOutput).to.equal(
        amountOut,
      );
    });

    it("burns LP tokens and removes liquidity through Router02", async function () {
      const liquidityAmount = hre.ethers.parseEther("2");
      await token0.approve(routerV2.target, liquidityAmount);
      await token1.approve(routerV2.target, liquidityAmount);
      await routerV2.addLiquidity(
        token0.target,
        token1.target,
        liquidityAmount,
        liquidityAmount,
        0,
        0,
        admin.address,
        DEADLINE,
      );

      const pairAddress = await factoryV2.getPair(token0.target, token1.target);
      const pair = await hre.ethers.getContractAt("IUniswapV2Pair", pairAddress);
      const lpBalance = await pair.balanceOf(admin.address);
      const liquidityToBurn = lpBalance / 2n;
      await pair.approve(routerV2.target, liquidityToBurn);

      const amounts = await routerV2.removeLiquidity.staticCall(
        token0.target,
        token1.target,
        liquidityToBurn,
        0,
        0,
        admin.address,
        DEADLINE,
      );
      const token0Before = await token0.balanceOf(admin.address);
      const token1Before = await token1.balanceOf(admin.address);
      const supplyBefore = await pair.totalSupply();

      await routerV2.removeLiquidity(
        token0.target,
        token1.target,
        liquidityToBurn,
        0,
        0,
        admin.address,
        DEADLINE,
      );

      expect(await token0.balanceOf(admin.address)).to.equal(token0Before + amounts.amountA);
      expect(await token1.balanceOf(admin.address)).to.equal(token1Before + amounts.amountB);
      expect(await pair.balanceOf(admin.address)).to.equal(lpBalance - liquidityToBurn);
      expect(await pair.totalSupply()).to.equal(supplyBefore - liquidityToBurn);
      const reserves = await pair.getReserves();
      expect(reserves.reserve0).to.equal(liquidityAmount - amounts.amountA);
      expect(reserves.reserve1).to.equal(liquidityAmount - amounts.amountB);
    });

    it("supports an ETH liquidity path through canonical WETH", async function () {
      const tokenAmount = hre.ethers.parseEther("1");
      const ethAmount = hre.ethers.parseEther("1");
      await token0.approve(routerV2.target, tokenAmount);

      await routerV2.addLiquidityETH(
        token0.target,
        tokenAmount,
        0,
        0,
        admin.address,
        DEADLINE,
        { value: ethAmount },
      );

      const pairAddress = await factoryV2.getPair(token0.target, ADDRESSES.weth);
      expect(pairAddress).not.to.equal(hre.ethers.ZeroAddress);
      expect(await weth.balanceOf(pairAddress)).to.equal(ethAmount);
    });
  });

  describe("Uniswap V3", function () {
    it("retains the Robinhood factory, router, NFPM and fee-tier wiring", async function () {
      expect(await factoryV3.owner()).to.equal(UNISWAP_OWNER);
      expect(await factoryV3.feeAmountTickSpacing(100)).to.equal(1);
      expect(await factoryV3.feeAmountTickSpacing(500)).to.equal(10);
      expect(await factoryV3.feeAmountTickSpacing(3000)).to.equal(60);
      expect(await factoryV3.feeAmountTickSpacing(10000)).to.equal(200);
      expect(await factoryV3.feeAmountTickSpacing(250)).to.equal(0);
      expect(await nfpm.factory()).to.equal(ADDRESSES.uniswapV3Factory);
      expect(await nfpm.WETH9()).to.equal(ADDRESSES.weth);
      expect(await nfpm.name()).to.equal("Uniswap V3 Positions NFT-V1");
      expect(await nfpm.symbol()).to.equal("UNI-V3-POS");
      expect(await swapRouter.factory()).to.equal(ADDRESSES.uniswapV3Factory);
      expect(await swapRouter.factoryV2()).to.equal(ADDRESSES.uniswapV2Factory);
      expect(await swapRouter.WETH9()).to.equal(ADDRESSES.weth);
      expect(await quoterV2.factory()).to.equal(ADDRESSES.uniswapV3Factory);
      expect(await quoterV2.WETH9()).to.equal(ADDRESSES.weth);
      await expect(factoryV3.createPool(token0.target, token1.target, 250)).to.be.reverted;
    });

    it("matches a QuoterV2 exact-input quote with the executed swap", async function () {
      const { fee, pool } = await mintV3Position();
      const amountIn = hre.ethers.parseEther("0.25");
      const [quotedAmountOut, quotedSqrtPriceX96, , gasEstimate] =
        await quoterV2.quoteExactInputSingle.staticCall({
          tokenIn: token0.target,
          tokenOut: token1.target,
          amountIn,
          fee,
          sqrtPriceLimitX96: 0,
        });

      expect(quotedAmountOut).to.be.gt(0);
      expect(gasEstimate).to.be.gt(0);
      expect((await pool.slot0()).sqrtPriceX96).to.equal(Q96);

      await token0.approve(swapRouter.target, amountIn);
      const token1Before = await token1.balanceOf(admin.address);
      await swapRouter.exactInputSingle({
        tokenIn: token0.target,
        tokenOut: token1.target,
        fee,
        recipient: admin.address,
        amountIn,
        amountOutMinimum: quotedAmountOut,
        sqrtPriceLimitX96: 0,
      });

      expect((await token1.balanceOf(admin.address)) - token1Before).to.equal(
        quotedAmountOut,
      );
      expect((await pool.slot0()).sqrtPriceX96).to.equal(quotedSqrtPriceX96);
    });

    it("matches a QuoterV2 exact-output quote with the executed swap", async function () {
      const { fee, pool } = await mintV3Position();
      const amountOut = hre.ethers.parseEther("0.1");
      const [quotedAmountIn, quotedSqrtPriceX96, , gasEstimate] =
        await quoterV2.quoteExactOutputSingle.staticCall({
          tokenIn: token0.target,
          tokenOut: token1.target,
          amount: amountOut,
          fee,
          sqrtPriceLimitX96: 0,
        });

      expect(quotedAmountIn).to.be.gt(0);
      expect(gasEstimate).to.be.gt(0);

      await token0.approve(swapRouter.target, quotedAmountIn);
      const token0Before = await token0.balanceOf(admin.address);
      const token1Before = await token1.balanceOf(admin.address);
      await swapRouter.exactOutputSingle({
        tokenIn: token0.target,
        tokenOut: token1.target,
        fee,
        recipient: admin.address,
        amountOut,
        amountInMaximum: quotedAmountIn,
        sqrtPriceLimitX96: 0,
      });

      expect(token0Before - (await token0.balanceOf(admin.address))).to.equal(
        quotedAmountIn,
      );
      expect((await token1.balanceOf(admin.address)) - token1Before).to.equal(amountOut);
      expect((await pool.slot0()).sqrtPriceX96).to.equal(quotedSqrtPriceX96);
    });

    it("matches a QuoterV2 two-hop exact-input quote with Universal Router", async function () {
      const routeToken = await deployRouteToken();
      const firstHop = await mintV3PositionFor(token0, routeToken);
      const secondHop = await mintV3PositionFor(routeToken, token1);
      const amountIn = hre.ethers.parseEther("0.25");
      const path = hre.ethers.solidityPacked(
        ["address", "uint24", "address", "uint24", "address"],
        [token0.target, firstHop.fee, routeToken.target, secondHop.fee, token1.target],
      );
      const [quotedAmountOut, sqrtPricesAfter, ticksCrossed, gasEstimate] =
        await quoterV2.quoteExactInput.staticCall(path, amountIn);

      expect(quotedAmountOut).to.be.gt(0);
      expect(sqrtPricesAfter).to.have.length(2);
      expect(ticksCrossed).to.have.length(2);
      expect(gasEstimate).to.be.gt(0);

      await approveUniversalRouter(token0, amountIn);
      const input = encodeV3Swap(admin.address, amountIn, quotedAmountOut, path);
      const routeTokenBefore = await routeToken.balanceOf(admin.address);
      const token1Before = await token1.balanceOf(admin.address);
      await universalRouter.execute(
        UNIVERSAL_ROUTER_COMMANDS.V3_SWAP_EXACT_IN,
        [input],
        DEADLINE,
      );

      expect(await routeToken.balanceOf(admin.address)).to.equal(routeTokenBefore);
      expect((await token1.balanceOf(admin.address)) - token1Before).to.equal(
        quotedAmountOut,
      );
      expect((await firstHop.pool.slot0()).sqrtPriceX96).to.equal(sqrtPricesAfter[0]);
      expect((await secondHop.pool.slot0()).sqrtPriceX96).to.equal(sqrtPricesAfter[1]);
    });

    it("matches a QuoterV2 two-hop exact-output quote with Universal Router", async function () {
      const routeToken = await deployRouteToken();
      const firstHop = await mintV3PositionFor(token0, routeToken);
      const secondHop = await mintV3PositionFor(routeToken, token1);
      const amountOut = hre.ethers.parseEther("0.1");
      const reversePath = hre.ethers.solidityPacked(
        ["address", "uint24", "address", "uint24", "address"],
        [token1.target, secondHop.fee, routeToken.target, firstHop.fee, token0.target],
      );
      const [quotedAmountIn, sqrtPricesAfter, ticksCrossed, gasEstimate] =
        await quoterV2.quoteExactOutput.staticCall(reversePath, amountOut);

      expect(quotedAmountIn).to.be.gt(0);
      expect(sqrtPricesAfter).to.have.length(2);
      expect(ticksCrossed).to.have.length(2);
      expect(gasEstimate).to.be.gt(0);

      await approveUniversalRouter(token0, quotedAmountIn);
      const input = encodeV3Swap(
        admin.address,
        amountOut,
        quotedAmountIn,
        reversePath,
      );
      const token0Before = await token0.balanceOf(admin.address);
      const routeTokenBefore = await routeToken.balanceOf(admin.address);
      const token1Before = await token1.balanceOf(admin.address);
      await universalRouter.execute(
        UNIVERSAL_ROUTER_COMMANDS.V3_SWAP_EXACT_OUT,
        [input],
        DEADLINE,
      );

      expect(token0Before - (await token0.balanceOf(admin.address))).to.equal(
        quotedAmountIn,
      );
      expect(await routeToken.balanceOf(admin.address)).to.equal(routeTokenBefore);
      expect((await token1.balanceOf(admin.address)) - token1Before).to.equal(amountOut);
    });

    it("creates and initializes a pool, mints an NFT position and swaps", async function () {
      const { fee, mintResult, pool, poolAddress } = await mintV3Position();
      expect((await pool.slot0()).unlocked).to.equal(true);
      expect(mintResult.tokenId).to.equal(1);
      expect(await nfpm.ownerOf(1)).to.equal(admin.address);
      expect((await nfpm.positions(1)).liquidity).to.be.gt(0);
      expect(await pool.liquidity()).to.be.gt(0);
      expect(await factoryV3.getPool(token0.target, token1.target, fee)).to.equal(poolAddress);
      expect(await factoryV3.getPool(token1.target, token0.target, fee)).to.equal(poolAddress);
      await expect(factoryV3.createPool(token0.target, token1.target, fee)).to.be.reverted;

      const tokenUri = await nfpm.tokenURI(1);
      expect(tokenUri).to.match(/^data:application\/json;base64,/);

      const amountIn = hre.ethers.parseEther("0.25");
      await token0.approve(swapRouter.target, amountIn);
      const swapParams = {
        tokenIn: token0.target,
        tokenOut: token1.target,
        fee,
        recipient: admin.address,
        amountIn,
        amountOutMinimum: 0,
        sqrtPriceLimitX96: 0,
      };
      const amountOut = await swapRouter.exactInputSingle.staticCall(swapParams);
      const token0Before = await token0.balanceOf(admin.address);
      const token1Before = await token1.balanceOf(admin.address);

      await swapRouter.exactInputSingle(swapParams);

      expect(await token0.balanceOf(admin.address)).to.equal(token0Before - amountIn);
      expect(await token1.balanceOf(admin.address)).to.equal(token1Before + amountOut);
    });

    it("executes exact-output swaps and restores the router cache sentinel", async function () {
      const { fee } = await mintV3Position();
      const amountOut = hre.ethers.parseEther("0.1");
      const amountInMaximum = hre.ethers.parseEther("0.5");
      await token0.approve(swapRouter.target, amountInMaximum);

      const params = {
        tokenIn: token0.target,
        tokenOut: token1.target,
        fee,
        recipient: admin.address,
        amountOut,
        amountInMaximum,
        sqrtPriceLimitX96: 0,
      };
      const amountIn = await swapRouter.exactOutputSingle.staticCall(params);
      const token0Before = await token0.balanceOf(admin.address);
      const token1Before = await token1.balanceOf(admin.address);

      await swapRouter.exactOutputSingle(params);

      expect(amountIn).to.be.lte(amountInMaximum);
      expect(await token0.balanceOf(admin.address)).to.equal(token0Before - amountIn);
      expect(await token1.balanceOf(admin.address)).to.equal(token1Before + amountOut);
      const cachedAmountIn = await hre.ethers.provider.getStorage(ADDRESSES.swapRouter02, 0);
      expect(BigInt(cachedAmountIn)).to.equal(hre.ethers.MaxUint256);
    });

    it("decreases an NFT position and collects the underlying tokens", async function () {
      await mintV3Position();
      const positionBefore = await nfpm.positions(1);
      const liquidityToRemove = positionBefore.liquidity / 2n;
      const decreaseParams = {
        tokenId: 1,
        liquidity: liquidityToRemove,
        amount0Min: 0,
        amount1Min: 0,
        deadline: DEADLINE,
      };
      const decreasedAmounts = await nfpm.decreaseLiquidity.staticCall(decreaseParams);
      await nfpm.decreaseLiquidity(decreaseParams);

      const positionAfterDecrease = await nfpm.positions(1);
      expect(positionAfterDecrease.liquidity).to.equal(
        positionBefore.liquidity - liquidityToRemove,
      );
      expect(positionAfterDecrease.tokensOwed0).to.equal(decreasedAmounts.amount0);
      expect(positionAfterDecrease.tokensOwed1).to.equal(decreasedAmounts.amount1);

      const collectParams = {
        tokenId: 1,
        recipient: admin.address,
        amount0Max: MAX_UINT128,
        amount1Max: MAX_UINT128,
      };
      const collectedAmounts = await nfpm.collect.staticCall(collectParams);
      const token0Before = await token0.balanceOf(admin.address);
      const token1Before = await token1.balanceOf(admin.address);
      await nfpm.collect(collectParams);

      expect(collectedAmounts.amount0).to.be.gt(0);
      expect(collectedAmounts.amount1).to.be.gt(0);
      expect(await token0.balanceOf(admin.address)).to.equal(
        token0Before + collectedAmounts.amount0,
      );
      expect(await token1.balanceOf(admin.address)).to.equal(
        token1Before + collectedAmounts.amount1,
      );
      const positionAfterCollect = await nfpm.positions(1);
      expect(positionAfterCollect.tokensOwed0).to.equal(0);
      expect(positionAfterCollect.tokensOwed1).to.equal(0);
    });
  });
});
