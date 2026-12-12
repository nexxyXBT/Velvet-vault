import { ethers } from "ethers";

export const SEPOLIA_RPC = "https://ethereum-sepolia-rpc.publicnode.com";
const STORAGE_KEY = "velvet_vault_session_pk_v1";

let cachedProvider: ethers.JsonRpcProvider | null = null;

export function getSepoliaProvider(): ethers.JsonRpcProvider {
  if (!cachedProvider) {
    cachedProvider = new ethers.JsonRpcProvider(SEPOLIA_RPC);
    cachedProvider.pollingInterval = 1000;
  }
  return cachedProvider;
}

export function getOrCreateSessionWallet(): ethers.Wallet {
  let pk = localStorage.getItem(STORAGE_KEY);
  if (!pk) {
    pk = ethers.Wallet.createRandom().privateKey;
    localStorage.setItem(STORAGE_KEY, pk);
  }
  return new ethers.Wallet(pk, getSepoliaProvider());
}

export function formatEthShort(wei: bigint | null): string {
  if (wei === null) return "0.0000";
  const num = Number(ethers.formatEther(wei));
  if (num === 0) return "0.0000";
  if (num < 0.0001) return "<0.0001";
  return num.toFixed(4);
}

export async function sweepSessionWallet(toAddress: string): Promise<string> {
  const wallet = getOrCreateSessionWallet();
  const provider = getSepoliaProvider();
  const balance = await provider.getBalance(wallet.address);
  const gasLimit = 21000n;
  const feeData = await provider.getFeeData();
  const maxFeePerGas =
    feeData.maxFeePerGas ?? feeData.gasPrice ?? ethers.parseUnits("5", "gwei");
  const maxPriorityFeePerGas =
    feeData.maxPriorityFeePerGas ?? ethers.parseUnits("1", "gwei");
  const gasCost = maxFeePerGas * gasLimit;

  if (balance <= gasCost) {
    throw new Error("Session balance too low to cover gas.");
  }

  const tx = await wallet.sendTransaction({
    to: toAddress,
    value: balance - gasCost,
    gasLimit,
    maxFeePerGas,
    maxPriorityFeePerGas,
  });
  await tx.wait();
  return tx.hash;
}
