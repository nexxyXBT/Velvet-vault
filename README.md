# Velvet Vault

![Network](https://img.shields.io/badge/Network-Ethereum%20Sepolia-3c3c3d?style=flat-square)
![FHE](https://img.shields.io/badge/FHE-Zama%20FHEVM-f5c518?style=flat-square)
![Contracts](<https://img.shields.io/badge/Contracts-Solidity%20(V4)-4a4a4a?style=flat-square>)
![Frontend](https://img.shields.io/badge/Frontend-React%20%2B%20TypeScript%20%2B%20Vite-5865f2?style=flat-square)
![Auth](https://img.shields.io/badge/Auth-Privy%20Embedded%20Wallets-ec2f84?style=flat-square)
![Deploy](https://img.shields.io/badge/Deploy-Vercel-111111?style=flat-square)

**Velvet Vault** is a confidential 5x5 onchain mines game deployed on **Ethereum Sepolia** and powered by **Zama
FHEVM**. Every round generates a 25-bit encrypted trap board directly onchain using homomorphic randomness
(`FHE.randEuint32()`), reveals only the exact tiles a player picks via KMS-verified public decryption proofs, and
unlocks the full encrypted board once a round ends for instant provable fairness.

- **Live App:** [velvet-vault.fun](https://www.velvet-vault.fun/)
- **Live Contract (`VelvetVaultV4`, Sepolia `11155111`):**
  [`0x3b1967EE142621D33a37Ba32fC6A08276Cc81dE1`](https://sepolia.etherscan.io/address/0x3b1967EE142621D33a37Ba32fC6A08276Cc81dE1)
- **3-Minute Demo & Pitch Video:** [Watch Demo & Pitch on X](https://x.com/nexus4lfe/status/2132255128002384079)
- **Launch X Thread:** [Read Launch Thread on X](https://x.com/nexus4lfe/status/2132255128002384079)


> **Disclaimer:** This project is not audited, endorsed or operated by Zama. Use at your own risk.

---

## Quick Start for Judges (Zero-Setup Testnet Play)

No external wallet or Sepolia faucet hunting required:

1. Open **[velvet-vault.fun](https://www.velvet-vault.fun/)** and sign in with **Email, Google, or Passkey** (Privy creates a silent embedded Sepolia wallet automatically).
2. Tap your balance in the top bar to open **Account Cashier**, then hit **Claim 0.02 Test ETH** to receive an instant drip from the built-in serverless faucet (`/api/faucet`).
3. Pick a difficulty tier, queue one or more vault tiles, hit **Unlock**, and either **Cash Out** or inspect the revealed 25-bit FHE trap mask via **Fairness Proof ↗** on Sepolia Etherscan.

---

## Why Velvet Vault Could Not Exist on a Transparent Blockchain

A real-money mines game requires **hidden persistent state** that stays unreadable during play, reveals **partial
slices** on demand without leaking the rest of the board, and cannot be rigged by a house operator:

- **Transparent EVM storage breaks the game immediately:** If trap positions lived in standard Solidity storage, any
  player or bot could read them via `eth_getStorageAt` before picking a tile and drain the house bankroll on turn 1.
- **Commit-reveal still relies on a trusted house server:** Offchain boards with hash commitments require a centralized
  backend to hold the secret board, evaluate each pick, and avoid stalling losing rounds.
- **Zama FHEVM removes the trusted server:** `VelvetVaultV4` generates the 25-bit trap board _onchain_ inside an
  `euint32` ciphertext (`FHE.allowThis(mask)` only), computes `FHE.and(boardMask, pickMask)` homomorphically to expose
  _only_ the chosen tiles, verifies the Zama KMS signature onchain via `FHE.checkSignatures`, and makes the original
  `boardMask` publicly decryptable only after the round settles (`Busted` or `CashedOut`).

---

## Architecture: Encrypted vs. Public State

| State / Value                                    | Visibility                                  | Lifecycle & Purpose                                                                                                                                                                    |
| :----------------------------------------------- | :------------------------------------------ | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `euint32 boardMask`                              | **Encrypted (`FHE.allowThis` only)**        | 25-bit onchain FHE trap map (`bit i = 1` trap, `0` safe). Unreadable while `Active` or `PendingReveal`. Unlocked via `FHE.makePubliclyDecryptable` only after `Busted` or `CashedOut`. |
| `euint32 pendingResultMask`                      | **Encrypted -> Publicly Decryptable Slice** | Homomorphic bitwise AND (`boardMask & pickMask`) revealing only the 1-25 tiles selected in the current turn. Unpicked bits stay zeroed and hidden.                                     |
| `revealedMask`, `pendingPickMask`                | Public (`uint32`)                           | Plaintext bitmasks preventing double-picks and enforcing turn state transitions.                                                                                                       |
| `difficulty`, `safeCount`, `betAmount`, `status` | Public                                      | Transparent wager accounting, deterministic basis-point multiplier math (`10000 bps = 1.00x`), and instant payout settlement.                                                          |

### Onchain Encrypted Randomness & Difficulty Tiers

Trap density is shaped purely through bitwise combinations of independent `FHE.randEuint32()` calls masked to 25 bits
(`0x1FFFFFF`):

| Tier              | Bitwise FHE Formula | Exact Trap Probability | Step Multiplier |
| :---------------- | :------------------ | :--------------------: | :-------------: |
| **Bold** (`0`)    | `r1 & r2`           |        `25.0%`         | `1.30x / tile`  |
| **Spicy** (`1`)   | `r1 & (r2 \| r3)`   |        `37.5%`         | `1.56x / tile`  |
| **Wild** (`2`)    | `r1`                |        `50.0%`         | `1.94x / tile`  |
| **Breaker** (`3`) | `r1 \| r2`          |        `75.0%`         | `3.88x / tile`  |

### End-to-End Round Flow

1. **Start (`startGame`)** — Locks the ETH wager and tier, generates `euint32 boardMask` onchain with contract-only ACL,
   and emits `boardHandle`.
2. **Pick (`pickTiles`)** — Player queues 1 to 25 tiles; the contract computes
   `resultMask = FHE.and(boardMask, pickMask)` and calls `FHE.makePubliclyDecryptable(resultMask)`.
3. **KMS Decryption (`publicDecrypt`)** — Frontend fetches the plaintext `trapMask` and KMS cryptographic
   `decryptionProof` via `@zama-fhe/relayer-sdk/web`.
4. **Verify & Settle (`resolvePick`)** — Contract runs
   `FHE.checkSignatures(handles, abi.encode(trapMask), decryptionProof)` onchain (reverting on any forged result),
   updating `safeCount` or busting the round.
5. **Cash Out & Audit (`cashOut` / Post-Round)** — After 1+ safe tiles, player claims ETH payout and the contract calls
   `FHE.makePubliclyDecryptable(boardMask)`. Anyone can decrypt `boardHandle` and verify
   `(clearBoard & pickMask) === trapMask` against `GameStarted`.

---

## Local Setup, Tests & Build

### 1. Smart Contracts (Hardhat + FHEVM Mock)

```bash
npm install
cp .env.example .env
npm run compile
npm test
npm run lint
```

### 2. Frontend (React + TypeScript + Vite)

```bash
cd frontend
npm install
cp .env.example .env
# Edit frontend/.env and set VITE_PRIVY_APP_ID
npx tsc --noEmit && npm run lint && npm run build
npm run dev
```

---

## Tech Stack & Deployment Notes

- **Contracts:** Solidity `0.8.27` (`cancun`), `@fhevm/solidity`, Hardhat
- **Frontend:** React 19, TypeScript, Vite, Ethers.js v6, `@zama-fhe/relayer-sdk/web`, `@privy-io/react-auth`
- **Headers:** `Cross-Origin-Opener-Policy: same-origin-allow-popups` configured in both `frontend/vercel.json` and
  `frontend/vite.config.ts`.
- **Vercel Deploy:** Import `nexxyXBT/Velvet-vault`, set **Root Directory** to `frontend`, add `VITE_PRIVY_APP_ID` (and
  optional `VITE_SEPOLIA_RPC`), and deploy.

### House Bankroll & Max Bet (`V4`)

- **Dynamic Max Bet (`maxBet()`):** Capped at **20% of the live house bankroll** (`address(this).balance / 5`) so winning multipliers remain covered as the pool grows or shrinks. The frontend reads `maxBet()` live onchain and displays the current cap in both **ETH** and **USD**.
- **Onchain Solvency Guard:** `startGame()` enforces `msg.value >= MIN_BET` and `address(this).balance >= msg.value * 2` directly in Solidity before generating the encrypted board.

```bash
# Check live bankroll, net profit, and max bet
npx hardhat run scripts/houseV4.ts --network sepolia

# Withdraw net profit only
WITHDRAW_ETH=profit npx hardhat run scripts/houseV4.ts --network sepolia
```
