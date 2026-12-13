import { ethers } from "ethers";

export const CONTRACT_ADDRESS = "0x3b1967EE142621D33a37Ba32fC6A08276Cc81dE1";
export const SEPOLIA_CHAIN_ID = 11155111;
export const SEPOLIA_RPC = import.meta.env.VITE_SEPOLIA_RPC || "https://ethereum-sepolia-rpc.publicnode.com";
export const ETHERSCAN_BASE = "https://sepolia.etherscan.io";
export const MIN_BET_ETH = 0.0001;
export const MIN_SAFE_CASHOUT = 1;

export const VELVET_VAULT_ABI = [
  "function startGame(uint8 difficulty) external payable returns (uint256 gameId)",
  "function pickTiles(uint256 gameId, uint32 pickMask) external",
  "function resolvePick(uint256 gameId, uint32 trapMask, bytes calldata decryptionProof) external",
  "function cashOut(uint256 gameId) external",
  "function activeGameOf(address player) external view returns (uint256)",
  "function highScoreBps(address player) external view returns (uint256)",
  "function maxBet() external view returns (uint256)",
  "function calculateMultiplierBps(uint8 difficulty, uint8 safeCount) external pure returns (uint256)",
  "event GameStarted(uint256 indexed gameId, address indexed player, uint8 difficulty, uint256 betAmount, bytes32 boardHandle)",
  "event GameEnded(uint256 indexed gameId, uint8 outcome, uint256 multiplierBps, uint256 payout, bytes32 boardHandle)",
  "function getGame(uint256 gameId) external view returns (address player, uint256 betAmount, uint32 revealedMask, uint32 pendingPickMask, uint8 difficulty, uint8 safeCount, uint8 status, bytes32 boardHandle, bytes32 pendingResultHandle)",
] as const;

export const VELVET_VAULT_IFACE = new ethers.Interface(VELVET_VAULT_ABI);

export const DIFFICULTIES = [
  { id: 0, name: "Bold", trapRate: "25%", step: "1.30x", desc: "Balanced · ~6 traps" },
  { id: 1, name: "Spicy", trapRate: "37.5%", step: "1.56x", desc: "Sharp climb · ~9 traps" },
  { id: 2, name: "Wild", trapRate: "50%", step: "1.94x", desc: "Coinflip · ~12 traps" },
  { id: 3, name: "Breaker", trapRate: "75%", step: "3.88x", desc: "Extreme · ~19 traps" },
] as const;

export const GameStatus = {
  None: 0,
  Active: 1,
  PendingReveal: 2,
  Busted: 3,
  CashedOut: 4,
} as const;

export interface GameState {
  gameId: bigint;
  player: string;
  betAmount: bigint;
  revealedMask: number;
  pendingPickMask: number;
  difficulty: number;
  safeCount: number;
  status: number;
  boardHandle: string;
  pendingResultHandle: string;
}

let cachedProvider: ethers.JsonRpcProvider | null = null;

export function getSepoliaProvider(): ethers.JsonRpcProvider {
  if (!cachedProvider) {
    cachedProvider = new ethers.JsonRpcProvider(SEPOLIA_RPC);
    cachedProvider.pollingInterval = 600;
  }
  return cachedProvider;
}

export function getReadContract() {
  return new ethers.Contract(CONTRACT_ADDRESS, VELVET_VAULT_ABI, getSepoliaProvider());
}

export function formatMultiplier(bps: bigint | number): string {
  return `${(Number(bps) / 10000).toFixed(2)}x`;
}

export function formatEthShort(wei: bigint | null): string {
  if (wei === null) return "0.0000";
  const num = Number(ethers.formatEther(wei));
  if (num === 0) return "0.0000";
  if (num < 0.0001) return "<0.0001";
  return num.toFixed(4);
}
