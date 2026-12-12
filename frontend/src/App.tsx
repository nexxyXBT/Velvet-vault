import { useCallback, useEffect, useState } from "react";
import { ethers } from "ethers";
import {
  CONTRACT_ADDRESS,
  DIFFICULTIES,
  ETHERSCAN_BASE,
  GameState,
  GameStatus,
  ensureSepoliaNetwork,
  formatMultiplier,
  getContract,
} from "./contract";
import { publicDecryptHandle } from "./fhe";
import { TileVisualStatus, VaultTile } from "./components/VaultTile";

function parseBool(v: unknown): boolean {
  return v === true || v === 1 || v === 1n || v === "true" || v === "1";
}

function shortAddr(addr: string): string {
  return `${addr.slice(0, 6)}...${addr.slice(-4)}`;
}

export default function App() {
  const [account, setAccount] = useState<string | null>(null);
  const [difficulty, setDifficulty] = useState<number>(0);
  const [game, setGame] = useState<GameState | null>(null);
  const [multiplierBps, setMultiplierBps] = useState<bigint>(10000n);
  const [highScoreBps, setHighScoreBps] = useState<bigint>(0n);
  const [revealedBoardMask, setRevealedBoardMask] = useState<number | null>(null);
  const [bustedTile, setBustedTile] = useState<number | null>(null);
  const [busyTile, setBusyTile] = useState<number | null>(null);
  const [actionLabel, setActionLabel] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showRules, setShowRules] = useState(false);

  const isWorking = actionLabel !== null || busyTile !== null;
  const isRoundLive =
    game !== null &&
    (game.status === GameStatus.Active || game.status === GameStatus.PendingReveal);
  const isPendingOnchain = game?.status === GameStatus.PendingReveal;
  const isRoundOver =
    game !== null &&
    (game.status === GameStatus.Busted || game.status === GameStatus.CashedOut);

  const getSigner = useCallback(async () => {
    const ethereum = (window as any).ethereum;
    if (!ethereum) throw new Error("Open Velvet Vault in a Web3 wallet browser.");
    await ensureSepoliaNetwork(ethereum);
    const provider = new ethers.BrowserProvider(ethereum);
    return provider.getSigner();
  }, []);

  const syncPlayerState = useCallback(async (addr: string, signerOrProvider?: ethers.Signer | ethers.Provider) => {
    const ethereum = (window as any).ethereum;
    const provider = signerOrProvider ?? new ethers.BrowserProvider(ethereum);
    const contract = getContract(provider);

    const [activeId, best] = await Promise.all([
      contract.activeGameOf(addr),
      contract.highScoreBps(addr),
    ]);
    setHighScoreBps(BigInt(best));

    const id = BigInt(activeId);
    if (id === 0n) return null;

    const raw = await contract.getGame(id);
    const parsed: GameState = {
      gameId: id,
      player: raw.player ?? raw[0],
      revealedMask: Number(raw.revealedMask ?? raw[1]),
      difficulty: Number(raw.difficulty ?? raw[2]),
      safeCount: Number(raw.safeCount ?? raw[3]),
      pendingTile: Number(raw.pendingTile ?? raw[4]),
      status: Number(raw.status ?? raw[5]),
      boardHandle: raw.boardHandle ?? raw[6],
      pendingResultHandle: raw.pendingResultHandle ?? raw[7],
    };
    setGame(parsed);
    setDifficulty(parsed.difficulty);

    const mult = await contract.calculateMultiplierBps(parsed.difficulty, parsed.safeCount);
    setMultiplierBps(BigInt(mult));
    return parsed;
  }, []);

  const revealFullBoard = useCallback(async (boardHandle: string) => {
    try {
      const { clearValue } = await publicDecryptHandle(boardHandle);
      setRevealedBoardMask(Number(BigInt(clearValue as any)));
    } catch {
      // User can retry via Verify Board button if relayer timed out
    }
  }, []);

  const connectWallet = useCallback(async () => {
    setError(null);
    try {
      const ethereum = (window as any).ethereum;
      if (!ethereum) throw new Error("No wallet detected. Open in a Web3 wallet browser.");
      const accounts: string[] = await ethereum.request({ method: "eth_requestAccounts" });
      await ensureSepoliaNetwork(ethereum);
      const addr = ethers.getAddress(accounts[0]);
      setAccount(addr);
      await syncPlayerState(addr);
    } catch (err: any) {
      setError(err?.shortMessage || err?.message || "Could not connect wallet.");
    }
  }, [syncPlayerState]);

  useEffect(() => {
    const ethereum = (window as any).ethereum;
    if (!ethereum) return;
    ethereum.request({ method: "eth_accounts" }).then((accs: string[]) => {
      if (accs?.[0]) {
        const addr = ethers.getAddress(accs[0]);
        setAccount(addr);
        syncPlayerState(addr).catch(() => {});
      }
    }).catch(() => {});
  }, [syncPlayerState]);

  const handleStartGame = async () => {
    setError(null);
    setRevealedBoardMask(null);
    setBustedTile(null);
    setActionLabel("Opening new vault...");
    try {
      const signer = await getSigner();
      const addr = await signer.getAddress();
      setAccount(addr);
      const contract = getContract(signer);
      const tx = await contract.startGame(difficulty);
      await tx.wait();
      await syncPlayerState(addr, signer);
    } catch (err: any) {
      setError(err?.shortMessage || err?.message || "Failed to start round.");
    } finally {
      setActionLabel(null);
    }
  };

  const resolvePending = async (currentGame: GameState, tileIndex: number, signer: ethers.Signer) => {
    const { clearValue, decryptionProof } = await publicDecryptHandle(
      currentGame.pendingResultHandle
    );
    const isTrap = parseBool(clearValue);
    const contract = getContract(signer);
    const resolveTx = await contract.resolvePick(
      currentGame.gameId,
      isTrap,
      decryptionProof
    );
    await resolveTx.wait();

    const addr = await signer.getAddress();
    const updated = await syncPlayerState(addr, signer);

    if (isTrap) {
      setBustedTile(tileIndex);
      setMultiplierBps(0n);
      const handle = updated?.boardHandle ?? currentGame.boardHandle;
      if (handle) revealFullBoard(handle);
    }
  };

  const handlePickTile = async (tileIndex: number) => {
    if (!game || isWorking || game.status !== GameStatus.Active) return;
    if (((game.revealedMask >> tileIndex) & 1) === 1) return;

    setError(null);
    setBusyTile(tileIndex);
    setActionLabel(`Unlocking vault #${tileIndex + 1}...`);
    try {
      const signer = await getSigner();
      const addr = await signer.getAddress();
      const contract = getContract(signer);

      const pickTx = await contract.pickTile(game.gameId, tileIndex);
      await pickTx.wait();

      const pendingGame = await syncPlayerState(addr, signer);
      if (pendingGame && pendingGame.status === GameStatus.PendingReveal) {
        await resolvePending(pendingGame, tileIndex, signer);
      }
    } catch (err: any) {
      setError(err?.shortMessage || err?.message || "Tile unlock interrupted.");
    } finally {
      setBusyTile(null);
      setActionLabel(null);
    }
  };

  const handleResumePending = async () => {
    if (!game || !isPendingOnchain || isWorking) return;
    setError(null);
    setBusyTile(game.pendingTile);
    setActionLabel(`Unlocking vault #${game.pendingTile + 1}...`);
    try {
      const signer = await getSigner();
      await resolvePending(game, game.pendingTile, signer);
    } catch (err: any) {
      setError(err?.shortMessage || err?.message || "Could not finish unlock.");
    } finally {
      setBusyTile(null);
      setActionLabel(null);
    }
  };

  const handleCashOut = async () => {
    if (!game || isWorking || game.status !== GameStatus.Active || game.safeCount === 0) return;
    setError(null);
    setActionLabel("Cashing out...");
    try {
      const signer = await getSigner();
      const addr = await signer.getAddress();
      const contract = getContract(signer);
      const tx = await contract.cashOut(game.gameId);
      await tx.wait();
      const updated = await syncPlayerState(addr, signer);
      const handle = updated?.boardHandle ?? game.boardHandle;
      if (handle) revealFullBoard(handle);
    } catch (err: any) {
      setError(err?.shortMessage || err?.message || "Cash out failed.");
    } finally {
      setActionLabel(null);
    }
  };

  const getTileStatus = (index: number): TileVisualStatus => {
    if (busyTile === index) return "pending";
    if (!game) return "locked";
    if (game.status === GameStatus.PendingReveal && game.pendingTile === index) {
      return "pending";
    }
    if (bustedTile === index) return "trap";
    const wasPicked = ((game.revealedMask >> index) & 1) === 1;
    if (wasPicked) {
      if (revealedBoardMask !== null && ((revealedBoardMask >> index) & 1) === 1) {
        return "trap";
      }
      return "safe";
    }
    if (isRoundOver && revealedBoardMask !== null) {
      return ((revealedBoardMask >> index) & 1) === 1
        ? "fairness-trap"
        : "fairness-safe";
    }
    return "locked";
  };

  const activeTier = DIFFICULTIES[game && isRoundLive ? game.difficulty : difficulty];

  const boardSubtitle = actionLabel
    ? actionLabel
    : isPendingOnchain
      ? `Vault #${game.pendingTile + 1} is mid-unlock.`
      : isRoundLive
        ? `${activeTier.name} tier · ${game.safeCount} cleared · pick a vault or cash out`
        : game?.status === GameStatus.Busted
          ? "Trap triggered. Full board decrypted for audit."
          : game?.status === GameStatus.CashedOut
            ? `Cashed out at ${formatMultiplier(multiplierBps)}.`
            : "Select a tier and open a vault to begin.";

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark" aria-hidden="true">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
              <rect x="4" y="10" width="16" height="11" rx="2.5" stroke="#fff" strokeWidth="2.2" />
              <path d="M8 10V7a4 4 0 0 1 8 0v3" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" />
              <circle cx="12" cy="15.5" r="1.6" fill="#fff" />
            </svg>
          </div>
          <div>
            <h1>Velvet Vault</h1>
            <p>Encrypted 5x5 grid on Sepolia</p>
          </div>
        </div>

        <div className="top-actions">
          <button type="button" className="btn-ghost" onClick={() => setShowRules(true)}>
            Rules
          </button>
          <button type="button" className="btn-wallet" onClick={connectWallet}>
            {account ? shortAddr(account) : "Connect"}
          </button>
        </div>
      </header>

      <main className="layout">
        <section className="card controls-stack">
          <div className="stat-grid">
            <div className="stat-cell">
              <div className="stat-label">Multiplier</div>
              <div className="stat-val accent">
                {game?.status === GameStatus.Busted ? "0.00x" : formatMultiplier(multiplierBps)}
              </div>
            </div>
            <div className="stat-cell">
              <div className="stat-label">Best Run</div>
              <div className="stat-val">{formatMultiplier(highScoreBps)}</div>
            </div>
          </div>

          <div>
            <div className="section-label">Risk Tier</div>
            <div className="tier-list">
              {DIFFICULTIES.map((tier) => (
                <button
                  key={tier.id}
                  type="button"
                  disabled={isRoundLive || isWorking}
                  className={`tier-btn ${difficulty === tier.id ? "selected" : ""}`}
                  onClick={() => setDifficulty(tier.id)}
                >
                  <div className="tier-head">
                    <span className="tier-name">{tier.name}</span>
                    <span className="tier-meta">{tier.trapRate} traps · {tier.step}</span>
                  </div>
                  <div className="tier-desc">{tier.desc}</div>
                </button>
              ))}
            </div>
          </div>

          {actionLabel && (
            <div className="round-status">
              <span className="pulse-dot" />
              <span>{actionLabel}</span>
            </div>
          )}

          {error && <div className="error-box">{error}</div>}

          {!account ? (
            <button type="button" className="btn-primary" onClick={connectWallet}>
              Connect Wallet
            </button>
          ) : isPendingOnchain ? (
            <button
              type="button"
              className="btn-primary"
              disabled={isWorking}
              onClick={handleResumePending}
            >
              {isWorking ? "Unlocking..." : `Finish Vault #${game.pendingTile + 1}`}
            </button>
          ) : isRoundLive ? (
            <button
              type="button"
              className="btn-cashout"
              disabled={isWorking || game.safeCount === 0}
              onClick={handleCashOut}
            >
              {game.safeCount > 0
                ? `Cash Out ${formatMultiplier(multiplierBps)}`
                : "Pick a Vault to Start"}
            </button>
          ) : (
            <button
              type="button"
              className="btn-primary"
              disabled={isWorking}
              onClick={handleStartGame}
            >
              {isRoundOver ? "Play Again" : "Enter Velvet Vault"}
            </button>
          )}

          {isRoundOver && revealedBoardMask === null && game?.boardHandle && (
            <button
              type="button"
              className="btn-ghost"
              disabled={isWorking}
              onClick={() => revealFullBoard(game.boardHandle)}
            >
              Audit Full Board
            </button>
          )}
        </section>

        <section className="card">
          <div className="board-head">
            <div>
              <div className="board-title">Vault Floor</div>
              <div className="board-sub">{boardSubtitle}</div>
            </div>
          </div>

          <div className="vault-grid">
            {Array.from({ length: 25 }, (_, i) => {
              const status = getTileStatus(i);
              const tileDisabled =
                !isRoundLive ||
                isPendingOnchain ||
                isWorking ||
                status !== "locked";
              return (
                <VaultTile
                  key={i}
                  index={i}
                  status={status}
                  stepLabel={activeTier.step}
                  disabled={tileDisabled}
                  onClick={() => handlePickTile(i)}
                />
              );
            })}
          </div>

          <div className="board-foot">
            <span>
              {game ? `Round #${game.gameId.toString()}` : "Ready"}
            </span>
            <a
              href={`${ETHERSCAN_BASE}/address/${CONTRACT_ADDRESS}`}
              target="_blank"
              rel="noreferrer"
            >
              Sepolia Contract
            </a>
          </div>
        </section>
      </main>

      {showRules && (
        <div className="modal-backdrop" onClick={() => setShowRules(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h2>How to Play</h2>
              <button type="button" className="btn-ghost" onClick={() => setShowRules(false)}>
                Close
              </button>
            </div>
            <ul className="modal-list">
              <li><strong>Pick a Risk Tier:</strong> Sweet (12.5% traps, 1.12x), Bold (25% traps, 1.30x), or Wild (50% traps, 1.94x).</li>
              <li><strong>Crack Vaults:</strong> Every safe vault multiplies your payout. Hit a trap and the round ends at 0.00x.</li>
              <li><strong>Cash Out Anytime:</strong> Lock in your multiplier after clearing at least one safe vault.</li>
              <li><strong>Encrypted Fairness:</strong> Trap positions stay encrypted onchain until you pick a tile, and the full 5x5 board decrypts when the round ends.</li>
            </ul>
            <button type="button" className="btn-primary" onClick={() => setShowRules(false)}>
              Back to Vault
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
