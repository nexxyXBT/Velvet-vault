import { expect } from "chai";
import { ethers, fhevm } from "hardhat";
import * as hre from "hardhat";
import { VelvetVault, VelvetVault__factory } from "../types";

describe("VelvetVault", function () {
  let vault: VelvetVault;

  before(async function () {
    if (!hre.fhevm.isMock) {
      this.skip();
    }
  });

  beforeEach(async function () {
    const factory = (await ethers.getContractFactory("VelvetVault")) as VelvetVault__factory;
    vault = (await factory.deploy()) as VelvetVault;
    await vault.waitForDeployment();
  });

  it("keeps boardMask private during active play and reveals it after game end", async function () {
    const [player] = await ethers.getSigners();

    // Start a Sweet (12.5% trap) game
    await (await vault.connect(player).startGame(0)).wait();
    const gameId = await vault.activeGameOf(player.address);
    expect(gameId).to.eq(1n);

    const gameBefore = await vault.getGame(gameId);
    expect(gameBefore.status).to.eq(1n); // Active

    // Confidentiality check: boardMask must NOT be publicly decryptable while active
    await expect(fhevm.publicDecrypt([gameBefore.boardHandle])).to.be.rejected;

    // Pick tiles until we either bust or get at least 1 safe gem to cash out
    let finished = false;
    for (let tile = 0; tile < 25 && !finished; tile++) {
      await (await vault.connect(player).pickTile(gameId, tile)).wait();
      const pending = await vault.getGame(gameId);
      expect(pending.status).to.eq(2n); // PendingReveal

      const decrypted = await fhevm.publicDecrypt([pending.pendingResultHandle]);
      const isTrap = Boolean(
        decrypted.clearValues[pending.pendingResultHandle as `0x${string}`],
      );

      // Integrity check: forged result with the real proof must revert
      await expect(
        vault.connect(player).resolvePick(gameId, !isTrap, decrypted.decryptionProof),
      ).to.be.reverted;

      // Resolve with authentic KMS proof
      await (
        await vault.connect(player).resolvePick(gameId, isTrap, decrypted.decryptionProof)
      ).wait();

      const afterPick = await vault.getGame(gameId);
      if (isTrap) {
        expect(afterPick.status).to.eq(3n); // Busted
        finished = true;
      } else {
        expect(afterPick.status).to.eq(1n); // Active
        expect(afterPick.safeCount).to.eq(1n);
        // Cash out after 1 safe gem
        await (await vault.connect(player).cashOut(gameId)).wait();
        const cashed = await vault.getGame(gameId);
        expect(cashed.status).to.eq(4n); // CashedOut
        expect(await vault.highScoreBps(player.address)).to.eq(11200n); // 1.12x
        finished = true;
      }
    }

    // Provable fairness check: boardMask IS publicly decryptable once the round ends
    const finalGame = await vault.getGame(gameId);
    const boardReveal = await fhevm.publicDecrypt([finalGame.boardHandle]);
    const clearMask = Number(
      boardReveal.clearValues[finalGame.boardHandle as `0x${string}`],
    );
    expect(clearMask).to.be.gte(0);
    expect(clearMask).to.be.lte(0x1ffffff);
  });
});
