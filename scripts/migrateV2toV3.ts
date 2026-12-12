import { ethers } from "hardhat";

const V2_ADDR = "0x5c527BC1d57E730BA9b1b058d00e5C96B565E105";

async function main() {
  const [deployer] = await ethers.getSigners();
  const provider = ethers.provider;

  // 1. Pull remaining bankroll from V2
  const v2Bal = await provider.getBalance(V2_ADDR);
  console.log("Old V2 balance:", ethers.formatEther(v2Bal), "ETH");

  if (v2Bal > 0n) {
    const v2 = new ethers.Contract(
      V2_ADDR,
      ["function withdrawHouse(uint256 amount) external"],
      deployer
    );
    console.log("Withdrawing house bankroll from V2...");
    const tx = await v2.withdrawHouse(v2Bal);
    await tx.wait();
    console.log("Withdrawn! Tx:", tx.hash);
  }

  // 2. Reserve gas buffer and fund V3 with the rest (up to 0.02 ETH)
  const walletBal = await provider.getBalance(deployer.address);
  console.log("Deployer balance:", ethers.formatEther(walletBal), "ETH");

  const gasReserve = ethers.parseEther("0.002");
  const targetBankroll = ethers.parseEther("0.02");
  const available = walletBal > gasReserve ? walletBal - gasReserve : 0n;
  const bankroll = available < targetBankroll ? available : targetBankroll;

  console.log("Deploying VelvetVaultV3 with", ethers.formatEther(bankroll), "ETH bankroll...");
  const Factory = await ethers.getContractFactory("VelvetVaultV3");
  const v3 = await Factory.deploy({ value: bankroll });
  await v3.waitForDeployment();

  const v3Addr = await v3.getAddress();
  console.log("\n✅ VelvetVaultV3 deployed at:", v3Addr);
  console.log("House bankroll:", ethers.formatEther(bankroll), "ETH");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
