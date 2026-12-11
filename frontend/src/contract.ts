import { ethers } from "ethers";

export const CONTRACT_ADDRESS = "0xB16e4a1f377C12E2ED7Ea6624567DE8db96e01B0";
export const SEPOLIA_CHAIN_ID_HEX = "0xaa36a7";
export const ETHERSCAN_BASE = "https://sepolia.etherscan.io";

export const VELVET_VAULT_ABI = [
  "function startGame(uint8 difficulty) external returns (uint256 gameId)",
  "function pickTile(uint256 gameId, uint8 tileIndex) external",
  "function resolvePick(uint256 gameId, bool isTrap, bytes calldata decryptionProof) external",
  "function cashOut(uint256 gameId) external",
  "function activeGameOf(address player) external view returns (uint256)",
  "function highScoreBps(address player) external view returns (uint256)",
  "function calculateMultiplierBps(uint8 difficulty, uint8 safeCount) external pure returns (uint256)",
  "function getGame(uint256 gameId) external view returns (address player, uint32 revealedMask, uint8 difficulty, uint8 safeCount, uint8 pendingTile, uint8 status, bytes32 boardHandle, bytes32 pendingResultHandle)",
] as const;

export const DIFFICULTIES = [
  { id: 0, name: "Sweet", trapRate: "12.5%", step: "1.12x", desc: "Low risk · smooth climb" },
  { id: 1, name: "Bold", trapRate: "25%", step: "1.30x", desc: "Balanced · sharp payouts" },
  { id: 2, name: "Wild", trapRate: "50%", step: "1.94x", desc: "High stakes · double-or-bust" },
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
  revealedMask: number;
  difficulty: number;
  safeCount: number;
  pendingTile: number;
  status: number;
  boardHandle: string;
  pendingResultHandle: string;
}

export async function ensureSepoliaNetwork(ethereum: any): Promise<void> {
  const currentChainId = await ethereum.request({ method: "eth_chainId" });
  if (currentChainId?.toLowerCase() === SEPOLIA_CHAIN_ID_HEX) return;

  try {
    await ethereum.request({
      method: "wallet_switchEthereumChain",
      params: [{ chainId: SEPOLIA_CHAIN_ID_HEX }],
    });
  } catch (err: any) {
    if (err?.code === 4902) {
      await ethereum.request({
        method: "wallet_addEthereumChain",
        params: [
          {
            chainId: SEPOLIA_CHAIN_ID_HEX,
            chainName: "Ethereum Sepolia",
            nativeCurrency: { name: "SepoliaETH", symbol: "ETH", decimals: 18 },
            rpcUrls: ["https://ethereum-sepolia-rpc.publicnode.com"],
            blockExplorerUrls: [ETHERSCAN_BASE],
          },
        ],
      });
    } else {
      throw err;
    }
  }
}

export function getContract(signerOrProvider: ethers.Signer | ethers.Provider) {
  return new ethers.Contract(CONTRACT_ADDRESS, VELVET_VAULT_ABI, signerOrProvider);
}

export function formatMultiplier(bps: bigint | number): string {
  return `${(Number(bps) / 10000).toFixed(2)}x`;
}
