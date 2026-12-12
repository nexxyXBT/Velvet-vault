import { ethers } from "hardhat";

async function main() {
  const seed = ethers.parseEther("0.02");
  const Factory = await ethers.getContractFactory("VelvetVaultV2");
  console.log("Deploying VelvetVaultV2 with 0.02 Sepolia ETH house bankroll...");
  const vault = await Factory.deploy({ value: seed });
  await vault.waitForDeployment();
  const addr = await vault.getAddress();
  console.log("VelvetVaultV2 deployed to:", addr);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
