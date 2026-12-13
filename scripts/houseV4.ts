import { ethers } from "hardhat";
const V4 = "0x3b1967EE142621D33a37Ba32fC6A08276Cc81dE1";
const SEED = ethers.parseEther("0.218530925307895397");
async function main() {
  const [owner] = await ethers.getSigners();
  const bal = await ethers.provider.getBalance(V4);
  const net = bal - SEED;
  console.log(
    "Bankroll:",
    ethers.formatEther(bal),
    "ETH | Net:",
    `${net >= 0n ? "+" : ""}${ethers.formatEther(net)} ETH | MaxBet:`,
    ethers.formatEther(bal / 5n),
    "ETH",
  );
  const req = process.env.WITHDRAW_ETH?.trim();
  if (!req) return;
  const amt = req.toLowerCase() === "profit" ? net : ethers.parseEther(req);
  if (amt <= 0n || amt > bal) throw new Error("Invalid withdraw amount");
  const v4 = new ethers.Contract(V4, ["function withdrawHouse(uint256) external"], owner);
  const tx = await v4.withdrawHouse(amt);
  await tx.wait();
  console.log("Withdrawn:", ethers.formatEther(amt), "ETH | Tx:", tx.hash);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
