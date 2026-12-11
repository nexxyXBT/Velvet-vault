# Velvet Vault

![Network](https://img.shields.io/badge/Network-Ethereum%20Sepolia-3c3c3d?style=flat-square)
![Encryption](https://img.shields.io/badge/FHE-Zama%20FHEVM-ffd208?style=flat-square)
![Contracts](https://img.shields.io/badge/Contracts-Solidity-363636?style=flat-square)
![Frontend](https://img.shields.io/badge/Frontend-React%20%2B%20TypeScript%20%2B%20Vite-646cff?style=flat-square)
![Hosting](https://img.shields.io/badge/Deploy-Vercel%20(COOP%2FCOEP)-000000?style=flat-square)

**Velvet Vault** is a confidential 5x5 grid game on **Ethereum Sepolia** powered by **Zama FHEVM**. Trap placements remain encrypted onchain as homomorphic ciphertext handles while players pick tiles, request KMS public decryption proofs, climb multipliers, cash out, and decrypt the full board mask after a round ends for provable fairness.

## Gameplay & Difficulty Tiers
- **5x5 Grid:** 25 tiles (`#1`–`#25`), tracked onchain with `revealedMask` and `safeCount`.
- **Multipliers:** Calculated in basis points (`10000 bps = 1.00x`) with per-player `highScoreBps`.

| Tier | Trap Density | Step Multiplier | Playstyle |
| :--- | :--- | :--- | :--- |
| **Sweet** | `12.5%` | `1.12x` / tile | Lower variance, longer streaks |
| **Bold** | `25.0%` | `1.30x` / tile | Balanced risk and reward |
| **Wild** | `50.0%` | `1.94x` / tile | High-stakes multiplier jumps |

## FHEVM & KMS Lifecycle
1. `startGame(difficulty)` — Initializes an encrypted 5x5 `boardHandle` on Ethereum Sepolia.
2. `pickTile(gameId, tileIndex)` — Locks `pendingTile` and produces `pendingResultHandle`.
3. `publicDecrypt([handle])` — `@zama-fhe/relayer-sdk/web` returns `clearValue` and `decryptionProof`.
4. `resolvePick(gameId, isTrap, decryptionProof)` — Verifies the KMS proof onchain and updates game state.
5. **Post-Round Audit** — Decrypts `boardHandle` once a round ends (`Cashed Out` or `Busted`) to reveal all 25 tiles.

## Tech Stack & Deploy
- **Contracts:** Solidity + Zama FHEVM (Hardhat)
- **Frontend:** React, TypeScript, Vite, Ethers.js v6, `@zama-fhe/relayer-sdk`, `lucide-react`
- **Headers:** `COOP: same-origin` and `COEP: require-corp` in `frontend/vercel.json` and `frontend/vite.config.ts`
- **Vercel:** Import `nexxyXBT/Velvet-vault`, set **Root Directory** to `frontend`, and deploy. Open the live `https://*.vercel.app` URL in a Web3 wallet browser (like Zerion) on **Ethereum Sepolia**.
