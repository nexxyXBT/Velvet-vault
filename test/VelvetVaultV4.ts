import { expect } from "chai";
import { ethers, fhevm } from "hardhat";
import * as hre from "hardhat";
import { VelvetVaultV4, VelvetVaultV4__factory } from "../types";

describe("VelvetVaultV4", function () {
  let vault: VelvetVaultV4;
  const HOUSE_SEED = ethers.parseEther("1.0");
  const WAGER = ethers.parseEther("0.01");

  before(async function () {
    if (!hre.fhevm.isMock) {
      this.skip();
    }
  });

  beforeEach(async function () {
    const factory = (await ethers.getContractFactory("VelvetVaultV4")) as VelvetVaultV4__factory;
    vault = (await factory.deploy({ value: HOUSE_SEED })) as VelvetVaultV4;
    await vault.waitForDeployment();
  });

  it("manages house bankroll, maxBet, and owner-only withdrawals", async function () {
    const [owner, player] = await ethers.getSigners();
    expect(await vault.maxBet()).to.eq(HOUSE_SEED / 5n);

    await expect(vault.connect(player).fundHouse({ value: ethers.parseEther("0.5") }))
      .to.emit(vault, "HouseFunded")
      .withArgs(player.address, ethers.parseEther("0.5"));

    await expect(vault.connect(player).withdrawHouse(ethers.parseEther("0.1"))).to.be.revertedWith("Not owner");
    await expect(vault.connect(owner).withdrawHouse(ethers.parseEther("5.0"))).to.be.revertedWith("Exceeds balance");

    await expect(vault.connect(owner).withdrawHouse(ethers.parseEther("0.5")))
      .to.emit(vault, "HouseWithdrawn")
      .withArgs(owner.address, ethers.parseEther("0.5"));
  });

  it("validates startGame, pickTiles, resolvePick, and cashOut edge cases", async function () {
    const [, player, stranger] = await ethers.getSigners();

    await expect(vault.connect(player).startGame(4, { value: WAGER })).to.be.revertedWith("Invalid difficulty");
    await expect(vault.connect(player).startGame(0, { value: ethers.parseEther("0.00001") })).to.be.revertedWith(
      "Bet too low",
    );
    await expect(vault.connect(player).startGame(0, { value: ethers.parseEther("2.0") })).to.be.revertedWith(
      "House bankroll too low",
    );

    await (await vault.connect(player).startGame(0, { value: WAGER })).wait();
    const gameId = await vault.activeGameOf(player.address);

    await expect(vault.connect(stranger).pickTiles(gameId, 1)).to.be.revertedWith("Not player");
    await expect(vault.connect(player).pickTiles(gameId, 0)).to.be.revertedWith("Invalid mask");
    await expect(vault.connect(player).pickTiles(gameId, 1 << 25)).to.be.revertedWith("Invalid mask");
    await expect(vault.connect(player).cashOut(gameId)).to.be.revertedWith("Clear at least 1 tile");
    await expect(vault.connect(player).resolvePick(gameId, 0, "0x")).to.be.revertedWith("Nothing pending");
  });

  it("computes exact multipliers across all 4 difficulty tiers", async function () {
    expect(await vault.calculateMultiplierBps(0, 1)).to.eq(13000n); // Bold 1.30x
    expect(await vault.calculateMultiplierBps(0, 2)).to.eq(16900n); // Bold 1.69x
    expect(await vault.calculateMultiplierBps(1, 1)).to.eq(15600n); // Spicy 1.56x
    expect(await vault.calculateMultiplierBps(1, 2)).to.eq(24336n); // Spicy 2.43x
    expect(await vault.calculateMultiplierBps(2, 1)).to.eq(19400n); // Wild 1.94x
    expect(await vault.calculateMultiplierBps(3, 1)).to.eq(38800n); // Breaker 3.88x
  });

  it("enforces board confidentiality during play, rejects forged KMS proofs, and verifies post-round fairness", async function () {
    const [, player] = await ethers.getSigners();

    await (await vault.connect(player).startGame(0, { value: WAGER })).wait();
    const gameId = await vault.activeGameOf(player.address);
    const activeGame = await vault.getGame(gameId);
    expect(activeGame.status).to.eq(1n); // Active

    // Confidentiality check: full board handle must NOT be decryptable while active
    await expect(fhevm.publicDecrypt([activeGame.boardHandle])).to.be.rejected;

    // Pick a 2-tile batch (tiles #0 and #1 -> mask 0b11 = 3)
    const pickMask = 0b11;
    await (await vault.connect(player).pickTiles(gameId, pickMask)).wait();
    const pending = await vault.getGame(gameId);
    expect(pending.status).to.eq(2n); // PendingReveal
    expect(pending.pendingPickMask).to.eq(BigInt(pickMask));

    // Board must STILL remain private while a pick is pending
    await expect(fhevm.publicDecrypt([pending.boardHandle])).to.be.rejected;

    // Publicly decrypt only the masked batch result
    const decrypted = await fhevm.publicDecrypt([pending.pendingResultHandle]);
    const trapMask = Number(decrypted.clearValues[pending.pendingResultHandle as `0x${string}`]);

    // Proof integrity check: forged trapMask with authentic KMS proof must revert
    await expect(vault.connect(player).resolvePick(gameId, trapMask ^ 1, decrypted.decryptionProof)).to.be.reverted;

    // Resolve with authentic KMS proof
    await (await vault.connect(player).resolvePick(gameId, trapMask, decrypted.decryptionProof)).wait();
    const afterResolve = await vault.getGame(gameId);

    if (trapMask === 0) {
      expect(afterResolve.status).to.eq(1n); // Active
      expect(afterResolve.safeCount).to.eq(2n);
      // Duplicate tile pick must revert
      await expect(vault.connect(player).pickTiles(gameId, 0b01)).to.be.revertedWith("Tile already picked");
      await (await vault.connect(player).cashOut(gameId)).wait();
      const cashed = await vault.getGame(gameId);
      expect(cashed.status).to.eq(4n); // CashedOut
      expect(await vault.highScoreBps(player.address)).to.eq(16900n);
    } else {
      expect(afterResolve.status).to.eq(3n); // Busted
    }

    // Provable fairness check: full board is now decryptable and matches the resolved batch mask
    const finalGame = await vault.getGame(gameId);
    const boardReveal = await fhevm.publicDecrypt([finalGame.boardHandle]);
    const clearBoard = Number(boardReveal.clearValues[finalGame.boardHandle as `0x${string}`]);
    expect(clearBoard).to.be.gte(0);
    expect(clearBoard).to.be.lte(0x1ffffff);
    expect(clearBoard & pickMask).to.eq(trapMask);
  });

  it("pays exact multiplier on safe cashout and zero on bust", async function () {
    const [, player] = await ethers.getSigners();
    let testedCashout = false;
    let testedBust = false;

    // Test cashout on Bold tier (75% single-tile survival per round)
    for (let attempt = 0; attempt < 12 && !testedCashout; attempt++) {
      await (await vault.connect(player).startGame(0, { value: WAGER })).wait();
      const gameId = await vault.activeGameOf(player.address);
      await (await vault.connect(player).pickTiles(gameId, 1)).wait();

      const pending = await vault.getGame(gameId);
      const decrypted = await fhevm.publicDecrypt([pending.pendingResultHandle]);
      const trapMask = Number(decrypted.clearValues[pending.pendingResultHandle as `0x${string}`]);
      await (await vault.connect(player).resolvePick(gameId, trapMask, decrypted.decryptionProof)).wait();

      if (trapMask === 0) {
        const expectedPayout = (WAGER * 13000n) / 10000n;
        await expect(vault.connect(player).cashOut(gameId))
          .to.emit(vault, "GameEnded")
          .withArgs(gameId, 4n, 13000n, expectedPayout, pending.boardHandle);
        testedCashout = true;
      }
    }
    expect(testedCashout).to.eq(true);

    // Test bust on Breaker tier (75% trap rate per tile -> 10 tiles is >99.9999% trap)
    for (let attempt = 0; attempt < 5 && !testedBust; attempt++) {
      await (await vault.connect(player).startGame(3, { value: WAGER })).wait();
      const gameId = await vault.activeGameOf(player.address);
      const pickMask = 0x3ff; // 10 tiles
      await (await vault.connect(player).pickTiles(gameId, pickMask)).wait();

      const pending = await vault.getGame(gameId);
      const decrypted = await fhevm.publicDecrypt([pending.pendingResultHandle]);
      const trapMask = Number(decrypted.clearValues[pending.pendingResultHandle as `0x${string}`]);

      if (trapMask !== 0) {
        await expect(vault.connect(player).resolvePick(gameId, trapMask, decrypted.decryptionProof))
          .to.emit(vault, "GameEnded")
          .withArgs(gameId, 3n, 0n, 0n, pending.boardHandle);
        testedBust = true;
      }
    }
    expect(testedBust).to.eq(true);
  });
});
