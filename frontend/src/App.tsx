import { useEffect, useState } from "react";
import { ethers } from "ethers";
import {
  Shield,
  Gem,
  Wallet,
  Loader2,
  Sparkles,
  ExternalLink,
  Eye,
} from "lucide-react";
import {
  CONTRACT_ADDRESS,
  DIFFICULTIES,
  ETHERSCAN_BASE,
  type GameState,
  GameStatus,
  ensureSepoliaNetwork,
  formatMultiplier,
  getContract,
} from "./contract";
import { publicDecryptHandle } from "./fhe";
import { VaultTile } from "./components/VaultTile";

declare global {
  interface Window {
    ethereum?: any;
  }
}

export default function App() {
  const [account, setAccount] = useState<string>("");
  const [difficulty, setDifficulty] = useState<number>(0);
  const [game, setGame] = useState<GameState | null>(null);
  const [highScoreBps, setHighScoreBps] = useState<bigint>(0n);
  const [currentMultBps, setCurrentMultBps] = useState<bigint>(10000n);
  const [revealedBoardMask, setRevealedBoardMask] = useState<number | null>(null);
  const [bustedTile, setBustedTile] = useState<number | null>(null);
  const [busyStep, setBusyStep] = useState<string>("");
  const [error, setError] = useState<string>("");

  async function getSigner() {
    if (!window.ethereum) throw new Error("Install MetaMask or Rabby to play.");
    await ensureSepoliaNetwork(window.ethereum);
    const provider = new ethers.BrowserProvider(window.ethereum);
    return provider.getSigner();
  }

  async function syncPlayerState(addr: string) {
    if (!window.ethereum) return;
    const provider = new ethers.BrowserProvider(window.ethereum);
    const contract = getContract(provider);

    const [activeId, best] = await Promise.all([
      contract.activeGameOf(addr),
      contract.highScoreBps(addr),
    ]);
    setHighScoreBps(best);

    if (activeId > 0n) {
      await refreshGame(activeId, provider);
    }
  }

  async function refreshGame(gameId: bigint, providerOrSigner?: ethers.Provider | ethers.Signer) {
    const runner = providerOrSigner ?? new ethers.BrowserProvider(window.ethereum);
    const contract = getContract(runner);
    const g = await contract.getGame(gameId);

    const parsed: GameState = {
      gameId,
      player: g.player,
      revealedMask: Number(g.revealedMask),
      difficulty: Number(g.difficulty),
      safeCount: Number(g.safeCount),
      pendingTile: Number(g.pendingTile),
      status: Number(g.status),
      boardHandle: g.boardHandle,
      pendingResultHandle: g.pendingResultHandle,
    };
    setGame(parsed);
    setDifficulty(parsed.difficulty);

    const mult = await contract.calculateMultiplierBps(parsed.difficulty, parsed.safeCount);
    setCurrentMultBps(mult);
    return parsed;
  }

  async function handleConnect() {
    try {
      setError("");
      setBusyStep("Connecting wallet...");
      const signer = await getSigner();
      const addr = await signer.getAddress();
      setAccount(addr);
      await syncPlayerState(addr);
    } catch (e: any) {
      setError(e?.shortMessage || e?.message || "Wallet connection failed");
    } finally {
      setBusyStep("");
    }
  }

  async function handleStartGame() {
    try {
      setError("");
      setRevealedBoardMask(null);
      setBustedTile(null);
      setBusyStep("Generating encrypted 5x5 trap board onchain...");

      const signer = await getSigner();
      const addr = await signer.getAddress();
      setAccount(addr);

      const contract = getContract(signer);
      const tx = await contract.startGame(difficulty);
      await tx.wait();

      const newId: bigint = await contract.activeGameOf(addr);
      await refreshGame(newId, signer);
    } catch (e: any) {
      setError(e?.shortMessage || e?.message || "Failed to start game");
    } finally {
      setBusyStep("");
    }
  }

  async function handlePickTile(tileIndex: number) {
    if (!game || game.status !== GameStatus.Active || busyStep) return;
    if ((game.revealedMask & (1 << tileIndex)) !== 0) return;

    try {
      setError("");
      const signer = await getSigner();
      const contract = getContract(signer);

      setBusyStep(`Locking tile #${tileIndex + 1} onchain...`);
      const pickTx = await contract.pickTile(game.gameId, tileIndex);
      await pickTx.wait();

      const pending = await refreshGame(game.gameId, signer);

      setBusyStep("Requesting KMS decryption proof...");
      const { clearValue, decryptionProof } = await publicDecryptHandle(
        pending.pendingResultHandle,
      );
      const isTrap = Boolean(clearValue);

      setBusyStep("Verifying KMS proof onchain...");
      const resolveTx = await contract.resolvePick(game.gameId, isTrap, decryptionProof);
      await resolveTx.wait();

      const updated = await refreshGame(game.gameId, signer);
      if (isTrap) {
        setBustedTile(tileIndex);
        await revealFullBoard(updated.boardHandle);
      }
    } catch (e: any) {
      setError(e?.shortMessage || e?.message || "Tile reveal failed");
    } finally {
      setBusyStep("");
    }
  }

  async function handleCashOut() {
    if (!game || game.status !== GameStatus.Active || game.safeCount === 0) return;
    try {
      setError("");
      setBusyStep("Cashing out & unlocking board for fairness check...");
      const signer = await getSigner();
      const contract = getContract(signer);

      const tx = await contract.cashOut(game.gameId);
      await tx.wait();

      const updated = await refreshGame(game.gameId, signer);
      const best = await contract.highScoreBps(account);
      setHighScoreBps(best);

      await revealFullBoard(updated.boardHandle);
    } catch (e: any) {
      setError(e?.shortMessage || e?.message || "Cash out failed");
    } finally {
      setBusyStep("");
    }
  }

  async function revealFullBoard(boardHandle: string) {
    try {
      setBusyStep("Decrypting full boardMask for provable fairness...");
      const { clearValue } = await publicDecryptHandle(boardHandle);
      setRevealedBoardMask(Number(clearValue));
    } catch {
      // User can also click Verify Full Encrypted Board manually if KMS is still finalizing
    }
  }

  useEffect(() => {
    if (!window.ethereum) return;
    const onAccountsChanged = (accounts: string[]) => {
      const next = accounts[0] || "";
      setAccount(next);
      if (next) syncPlayerState(next);
      else setGame(null);
    };
    window.ethereum.on?.("accountsChanged", onAccountsChanged);
    return () => window.ethereum.removeListener?.("accountsChanged", onAccountsChanged);
  }, []);

  const isRoundActive = game?.status === GameStatus.Active;
  const isRoundEnded =
    game?.status === GameStatus.Busted || game?.status === GameStatus.CashedOut;

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-badge">
            <Shield size={22} color="#fff" />
          </div>
          <div>
            <h1>Velvet Vault</h1>
            <p>Confidential 5×5 FHEVM Grid · Ethereum Sepolia</p>
          </div>
        </div>

        <button className="wallet-btn" onClick={handleConnect} disabled={!!busyStep}>
          <Wallet size={16} />
          {account ? `${account.slice(0, 6)}…${account.slice(-4)}` : "Connect Wallet"}
        </button>
      </header>

      <main className="layout">
        <section className="glass-card panel-stack">
          <div className="stat-row">
            <div className="stat-box">
              <div className="stat-label">Multiplier</div>
              <div className="stat-value">
                {game?.status === GameStatus.Busted ? "0.00x" : formatMultiplier(currentMultBps)}
              </div>
            </div>
            <div className="stat-box">
              <div className="stat-label">Best Run</div>
              <div className="stat-value">{formatMultiplier(highScoreBps)}</div>
            </div>
          </div>

          <div>
            <div className="stat-label" style={{ marginBottom: 8 }}>
              Difficulty Tier
            </div>
            <div className="diff-list">
              {DIFFICULTIES.map((d) => (
                <button
                  key={d.id}
                  className={`diff-btn ${difficulty === d.id ? "active" : ""}`}
                  onClick={() => setDifficulty(d.id)}
                  disabled={isRoundActive || !!busyStep}
                >
                  <div className="diff-top">
                    <span>{d.name}</span>
                    <span>
                      {d.trapRate} traps · {d.step}
                    </span>
                  </div>
                  <div className="diff-sub">{d.desc}</div>
                </button>
              ))}
            </div>
          </div>

          {!isRoundActive ? (
            <button className="primary-btn" onClick={handleStartGame} disabled={!!busyStep}>
              {busyStep ? <Loader2 size={17} className="spin" /> : <Sparkles size={17} />}
              {game ? "Start New Vault" : "Enter Velvet Vault"}
            </button>
          ) : (
            <button
              className="cashout-btn"
              onClick={handleCashOut}
              disabled={!!busyStep || (game?.safeCount ?? 0) === 0}
            >
              <Gem size={17} />
              Cash Out ({formatMultiplier(currentMultBps)})
            </button>
          )}

          {isRoundEnded && revealedBoardMask === null && game?.boardHandle && (
            <button
              className="wallet-btn"
              style={{ width: "100%" }}
              onClick={() => revealFullBoard(game.boardHandle)}
              disabled={!!busyStep}
            >
              <Eye size={16} />
              Verify Full Encrypted Board
            </button>
          )}

          {busyStep && (
            <div className="status-banner">
              <Loader2 size={16} className="spin" />
              <span>{busyStep}</span>
            </div>
          )}

          {error && <div className="error-banner">{error}</div>}
        </section>

        <section className="glass-card">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <div>
              <strong>
                {game ? `Vault #${game.gameId.toString()}` : "Encrypted 5×5 Grid"}
              </strong>
              <div style={{ fontSize: "0.78rem", color: "var(--muted)", marginTop: 2 }}>
                {game?.status === GameStatus.Busted
                  ? "Busted — trap triggered. Full board unlocked for verification."
                  : game?.status === GameStatus.CashedOut
                    ? `Cashed out at ${formatMultiplier(currentMultBps)}! Board unlocked.`
                    : isRoundActive
                      ? `${game.safeCount} safe gems cleared · unclicked tiles remain encrypted`
                      : "Start a round to generate an onchain FHE trap mask."}
              </div>
            </div>
          </div>

          <div className="grid-5x5">
            {Array.from({ length: 25 }, (_, i) => {
              const wasPicked = game ? (game.revealedMask & (1 << i)) !== 0 : false;
              const isPending =
                game?.status === GameStatus.PendingReveal && game.pendingTile === i;
              const isBustedHere = bustedTile === i;
              const fairnessKnown = revealedBoardMask !== null;
              const isFairnessTrap = fairnessKnown && ((revealedBoardMask >> i) & 1) === 1;

              const status = isPending
                ? "pending"
                : isBustedHere || (wasPicked && isFairnessTrap)
                  ? "trap"
                  : wasPicked
                    ? "safe"
                    : fairnessKnown
                      ? isFairnessTrap
                        ? "fairness-trap"
                        : "fairness-safe"
                      : "locked";

              return (
                <VaultTile
                  key={i}
                  index={i}
                  status={status}
                  stepLabel={DIFFICULTIES[difficulty]?.step}
                  disabled={!isRoundActive || wasPicked || !!busyStep}
                  onClick={() => handlePickTile(i)}
                />
              );
            })}
          </div>

          <div className="fairness-footer">
            <span>
              Board Handle:{" "}
              {game?.boardHandle ? `${game.boardHandle.slice(0, 14)}…` : "—"}
            </span>
            <a
              href={`${ETHERSCAN_BASE}/address/${CONTRACT_ADDRESS}#code`}
              target="_blank"
              rel="noreferrer"
            >
              Verified Contract <ExternalLink size={12} style={{ display: "inline" }} />
            </a>
          </div>
        </section>
      </main>
    </div>
  );
}
