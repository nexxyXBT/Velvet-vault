import { ethers } from "hardhat";

const V3_ADDR = "0xd5Ee0ACAD1018fAD133317a895E9f18A7BA29ddA";

async function main() {
  const [deployer] = await ethers.getSigners();
  console.log("Deploying VelvetVaultV4 with:", deployer.address);

  const v4 = await ethers.deployContract("VelvetVaultV4");
  await v4.waitForDeployment();
  const v4Addr = await v4.getAddress();
  console.log("VelvetVaultV4 deployed at:", v4Addr);

  const v3Bal = await ethers.provider.getBalance(V3_ADDR);
  if (v3Bal > 0n) {
    console.log("Withdrawing", ethers.formatEther(v3Bal), "ETH from V3...");
    const v3 = new ethers.Contract(V3_ADDR, ["function withdrawHouse(uint256 amount) external"], deployer);
    const wTx = await v3.withdrawHouse(v3Bal);
    await wTx.wait();

    console.log("Funding V4 house bankroll...");
    const fTx = await deployer.sendTransaction({ to: v4Addr, value: v3Bal });
    await fTx.wait();
  }

  const newHouse = await ethers.provider.getBalance(v4Addr);
  console.log("=== V4 READY ===");
  console.log("V4_ADDRESS:", v4Addr);
  console.log("House Bankroll:", ethers.formatEther(newHouse), "ETH");
  console.log("Max Bet:", ethers.formatEther(newHouse / 5n), "ETH");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
