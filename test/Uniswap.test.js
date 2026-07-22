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

describe("Robinhood Uniswap offline mock", function () {
  let admin;
  let factoryV2;
  let routerV2;
  let factoryV3;
  let nfpm;
  let swapRouter;
  let weth;
  let snapshot;
  let token0;
  let token1;

  before(async function () {
    [admin] = await hre.ethers.getSigners();
    await deployUniswap();

    factoryV2 = await hre.ethers.getContractAt("IUniswapV2Factory", ADDRESSES.uniswapV2Factory);
    routerV2 = await hre.ethers.getContractAt("IUniswapV2Router02", ADDRESSES.uniswapV2Router02);
    factoryV3 = await hre.ethers.getContractAt("IUniswapV3Factory", ADDRESSES.uniswapV3Factory);
    nfpm = await hre.ethers.getContractAt(
      "INonfungiblePositionManager",
      ADDRESSES.nonfungiblePositionManager,
    );
    swapRouter = await hre.ethers.getContractAt("ISwapRouter02", ADDRESSES.swapRouter02);
    weth = await hre.ethers.getContractAt("IWETH", ADDRESSES.weth);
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

  async function mintV3Position(liquidityAmount = hre.ethers.parseEther("2")) {
    const fee = 3000;
    const poolAddress = await factoryV3.createPool.staticCall(token0.target, token1.target, fee);
    await factoryV3.createPool(token0.target, token1.target, fee);

    const pool = await hre.ethers.getContractAt("IUniswapV3Pool", poolAddress);
    await pool.initialize(Q96);

    await token0.approve(nfpm.target, liquidityAmount);
    await token1.approve(nfpm.target, liquidityAmount);
    const mintParams = {
      token0: token0.target,
      token1: token1.target,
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

    return { fee, mintParams, mintResult, pool, poolAddress };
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
      await expect(factoryV3.createPool(token0.target, token1.target, 250)).to.be.reverted;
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
