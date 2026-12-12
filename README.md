# Velvet Vault

![Network](https://img.shields.io/badge/Network-Ethereum%20Sepolia-3c3c3d?style=flat-square)
![FHE](https://img.shields.io/badge/FHE-Zama%20FHEVM-f5c518?style=flat-square)
![Contracts](https://img.shields.io/badge/Contracts-Solidity%20(V4)-4a4a4a?style=flat-square)
![Frontend](https://img.shields.io/badge/Frontend-React%20%2B%20TypeScript%20%2B%20Vite-5865f2?style=flat-square)
![Auth](https://img.shields.io/badge/Auth-Privy%20Embedded%20Wallets-ec2f84?style=flat-square)
![Deploy](https://img.shields.io/badge/Deploy-Vercel-111111?style=flat-square)

**Velvet Vault** is a confidential 5×5 onchain mines game on **Ethereum Sepolia** powered by **Zama FHEVM**. Trap placements remain encrypted onchain as homomorphic ciphertext handles while players wager ETH, pick tiles, verify KMS public decryption proofs, climb multipliers, cash out anytime (1-tile minimum), and decrypt the full board mask after a round ends for provable fairness.

**Live App:** [velvet-valt.vercel.app](https://velvet-valt.vercel.app)  
**Live Contract (`VelvetVaultV4`):** `0x3b1967EE142621D33a37Ba32fC6A08276Cc81dE1`

---

## Gameplay & Difficulty Tiers

* **5×5 Grid:** 25 tiles (`#1` – `#25`), tracked onchain with `revealedMask` and `safeCount`. Supports single-tile or multi-tile selection per turn.
* **Multipliers:** Calculated in basis points (`10000 bps = 1.00x`) with per-player `highScoreBps` and 1-tile minimum cashout.
* **Bankroll Protection:** Max wager is dynamically capped onchain relative to the live house bankroll.

| Tier | Trap Density | Step Multiplier | Playstyle |
| :--- | :--- | :--- | :--- |
| **Bold** | `25.0%` | `1.30x / tile` | Balanced risk and steady climbs |
| **Spicy** | `37.5%` | `1.56x / tile` | Sharper tension and faster scaling |
| **Wild** | `50.0%` | `1.94x / tile` | High-stakes multiplier jumps |
| **Breaker** | `75.0%` | `3.88x / tile` | Extreme volatility, massive per-tile jumps |

---

## FHEVM & KMS Lifecycle

1. **Start Round (`startGame`)** — Accepts the ETH wager, locks the difficulty tier, and initializes an encrypted 5×5 `boardHandle` on Ethereum Sepolia.
2. **Pick Tiles** — Locks selected tile(s) and produces the encrypted result handle(s) onchain.
3. **KMS Public Decryption (`publicDecrypt`)** — `@zama-fhe/relayer-sdk/web` fetches the decrypted `clearValue` alongside its cryptographic `decryptionProof`.
4. **Onchain Verification (`resolvePick`)** — Verifies the KMS proof onchain, updating `safeCount`, `revealedMask`, and live payout state (or busting the round on a trap).
5. **Post-Round Audit** — Decrypts `boardHandle` once a round ends (`Cashed Out` or `Busted`) to reveal all 25 tiles, highlighting player picks while dimming unpicked tiles for instant verification.

---

## Frontend & UX Polish

* **Onboarding:** Embedded wallet authentication via **Privy** so players can jump straight in on mobile or desktop without manual extension setup.
* **Mobile-First Experience:** Portrait-responsive 5×5 vault grid, custom pink faceted hex branding, haptic feedback on clicks/reveals/cashouts/traps, and a floating win overlay with one-tap **Share on X**.
* **Audio Engine:** Looping dark-electronic soundtrack (`bgm.mp3`) + Web Audio API sound effects with automatic pause/resume on tab switch or app exit.
* **Social Previews:** Custom `favicon.svg` and compressed `1200×630` `og-card.jpg` for clean link cards on X, WhatsApp, and Telegram.

---

## Tech Stack & Deploy

* **Contracts:** Solidity + Zama FHEVM (Hardhat)
* **Frontend:** React, TypeScript, Vite, Ethers.js v6, `@zama-fhe/relayer-sdk`, `@privy-io/react-auth`, `lucide-react`
* **Headers:** `COOP: same-origin-allow-popups` and `COEP` configured in `frontend/vercel.json` and `frontend/vite.config.ts`
* **Vercel:** Import `nexxyXBT/Velvet-vault`, set **Root Directory** to `frontend`, and deploy.

---

## House Bankroll Management (`V4`)

Check live contract bankroll, net profit, and max bet:
```bash
npx hardhat run scripts/houseV4.ts --network sepolia
```

Withdraw net profit only (leaves initial seed in the contract):
```bash
WITHDRAW_ETH=profit npx hardhat run scripts/houseV4.ts --network sepolia
```

Withdraw a custom ETH amount:
```bash
WITHDRAW_ETH=0.05 npx hardhat run scripts/houseV4.ts --network sepolia
```
