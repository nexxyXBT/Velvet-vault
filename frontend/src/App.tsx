import { useCallback, useEffect, useRef, useState } from "react";
import { ethers } from "ethers";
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
import { getFheInstance, publicDecryptHandle } from "./fhe";
import { type TileVisualStatus, VaultTile } from "./components/VaultTile";
import {
  formatEthShort,
  getOrCreateSessionWallet,
  getSepoliaProvider,
  sweepSessionWallet,
} from "./sessionWallet";

function parseBool(v: unknown): boolean {
  return v === true || v === 1 || v === 1n || v === "true" || v === "1";
}

function shortAddr(addr: string): string {
  return `${addr.slice(0, 6)}...${addr.slice(-4)}`;
}

function friendlyError(err: any, fallback: string): string {
  const msg = String(err?.shortMessage || err?.message || "").toLowerCase();
  if (msg.includes("rejected") || msg.includes("denied") || err?.code === 4001) {
    return "Action canceled.";
  }
  if (msg.includes("insufficient funds") || msg.includes("too low")) {
    return "Not enough ETH for gas. Tap +0.01 to top up.";
  }
  if (msg.includes("network") || msg.includes("timeout") || msg.includes("fetch")) {
    return "Connection hiccup. Tap again to retry.";
  }
  return fallback;
}

const MIN_SESSION_ETH = ethers.parseEther("0.0005");

export default function App() {
  const [account, setAccount] = useState<string | null>(null);
  const [walletBalance, setWalletBalance] = useState<bigint | null>(null);
  const [sessionAddr, setSessionAddr] = useState<string>("");
  const [sessionBalance, setSessionBalance] = useState<bigint>(0n);
  const [useSession, setUseSession] = useState<boolean>(false);

  const [difficulty, setDifficulty] = useState<number>(0);
  const [game, setGame] = useState<GameState | null>(null);
  const [multiplierBps, setMultiplierBps] = useState<bigint>(10000n);
  const [highScoreBps, setHighScoreBps] = useState<bigint>(0n);
  const [revealedBoardMask, setRevealedBoardMask] = useState<number | null>(null);
  const [optimisticSafeTiles, setOptimisticSafeTiles] = useState<number[]>([]);
  const [optimisticBusted, setOptimisticBusted] = useState<boolean>(false);
  const [bustedTile, setBustedTile] = useState<number | null>(null);
  const [busyTile, setBusyTile] = useState<number | null>(null);
  const [buttonTask, setButtonTask] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showRules, setShowRules] = useState(false);

  const bgResolveRef = useRef<Promise<void> | null>(null);

  const isBusy = buttonTask !== null || busyTile !== null;
  const activePlayer = useSession && sessionAddr ? sessionAddr : account;

  const isRoundOver =
    optimisticBusted ||
    (game !== null &&
      (game.status === GameStatus.Busted || game.status === GameStatus.CashedOut));
  const isRoundLive =
    !optimisticBusted &&
    game !== null &&
    (game.status === GameStatus.Active || game.status === GameStatus.PendingReveal);
  const isPendingOnchain =
    !optimisticBusted &&
    game?.status === GameStatus.PendingReveal &&
    bgResolveRef.current === null;

  const effectiveSafeCount = (() => {
    if (!game) return 0;
    let count = game.safeCount;
    for (const idx of optimisticSafeTiles) {
      if (((game.revealedMask >> idx) & 1) === 0) count += 1;
    }
    return count;
  })();

  // Pre-warm SDK & load local session wallet silently on mount
  useEffect(() => {
    getFheInstance().catch(() => {});
    const sw = getOrCreateSessionWallet();
    setSessionAddr(sw.address);
    getSepoliaProvider()
      .getBalance(sw.address)
      .then((bal) => {
        setSessionBalance(bal);
        if (bal >= MIN_SESSION_ETH) setUseSession(true);
      })
      .catch(() => {});
  }, []);

  const refreshBalances = useCallback(
    async (mainAddr?: string | null) => {
      const provider = getSepoliaProvider();
      const sw = getOrCreateSessionWallet();
      const targetMain = mainAddr !== undefined ? mainAddr : account;

      const [sBal, mBal] = await Promise.all([
        provider.getBalance(sw.address).catch(() => 0n),
        targetMain
          ? provider.getBalance(targetMain).catch(() => null)
          : Promise.resolve(null),
      ]);
      setSessionBalance(sBal);
      if (targetMain) setWalletBalance(mBal);
    },
    [account]
  );

  const getMainSigner = useCallback(async () => {
    const ethereum = (window as any).ethereum;
    if (!ethereum) throw new Error("Open Velvet Vault in a Web3 wallet browser.");
    await ensureSepoliaNetwork(ethereum);
    const provider = new ethers.BrowserProvider(ethereum);
    return provider.getSigner();
  }, []);

  const getActiveSigner = useCallback(async (): Promise<ethers.Signer> => {
    if (useSession) {
      if (sessionBalance < MIN_SESSION_ETH) {
        throw new Error("Insufficient funds");
      }
      return getOrCreateSessionWallet();
    }
    return getMainSigner();
  }, [useSession, sessionBalance, getMainSigner]);

  const syncPlayerState = useCallback(
    async (addr: string, signerOrProvider?: ethers.Signer | ethers.Provider) => {
      const provider = signerOrProvider ?? getSepoliaProvider();
      const contract = getContract(provider);

      const [activeId, best] = await Promise.all([
        contract.activeGameOf(addr),
        contract.highScoreBps(addr),
      ]);
      setHighScoreBps(BigInt(best));

      const id = BigInt(activeId);
      if (id === 0n) {
        setGame(null);
        setMultiplierBps(10000n);
        return null;
      }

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

      if (parsed.status === GameStatus.Busted) {
        setMultiplierBps(0n);
      } else {
        const mult = await contract.calculateMultiplierBps(
          parsed.difficulty,
          parsed.safeCount
        );
        setMultiplierBps(BigInt(mult));
      }
      return parsed;
    },
    []
  );

  const revealFullBoard = useCallback(async (boardHandle: string) => {
    try {
      const { clearValue } = await publicDecryptHandle(boardHandle);
      setRevealedBoardMask(Number(BigInt(clearValue as any)));
    } catch {
      // User can tap Reveal All Traps if needed
    }
  }, []);

  const resolvePending = useCallback(
    async (currentGame: GameState, tileIndex: number, signer: ethers.Signer) => {
      const { clearValue, decryptionProof } = await publicDecryptHandle(
        currentGame.pendingResultHandle
      );
      const isTrap = parseBool(clearValue);
      const contract = getContract(signer);

      // Flip immediately once the result is ready
      setBusyTile(null);
      if (isTrap) {
        setBustedTile(tileIndex);
        setOptimisticBusted(true);
        setMultiplierBps(0n);
      } else {
        setOptimisticSafeTiles((prev) =>
          prev.includes(tileIndex) ? prev : [...prev, tileIndex]
        );
        contract
          .calculateMultiplierBps(currentGame.difficulty, currentGame.safeCount + 1)
          .then((m) => setMultiplierBps(BigInt(m)))
          .catch(() => {});
      }

      // Settle silently in the background
      const settlePromise = (async () => {
        try {
          const resolveTx = await contract.resolvePick(
            currentGame.gameId,
            isTrap,
            decryptionProof
          );
          await resolveTx.wait();
          const addr = await signer.getAddress();
          const [updated] = await Promise.all([
            syncPlayerState(addr, signer),
            refreshBalances(),
          ]);
          setOptimisticSafeTiles((prev) => prev.filter((t) => t !== tileIndex));
          if (isTrap) {
            setOptimisticBusted(false);
            setMultiplierBps(0n);
            const handle = updated?.boardHandle ?? currentGame.boardHandle;
            if (handle) revealFullBoard(handle);
          }
        } catch {
          setOptimisticSafeTiles((prev) => prev.filter((t) => t !== tileIndex));
          setOptimisticBusted(false);
        } finally {
          bgResolveRef.current = null;
        }
      })();

      bgResolveRef.current = settlePromise;

      // In standard wallet mode, await settlement so popups don't overlap
      if (!useSession) {
        await settlePromise;
      }
    },
    [refreshBalances, revealFullBoard, syncPlayerState, useSession]
  );

  // Sync player state on account/mode switch & silently auto-finish stuck tiles in Instant Play
  useEffect(() => {
    if (!activePlayer) return;
    setGame(null);
    setRevealedBoardMask(null);
    setOptimisticSafeTiles([]);
    setOptimisticBusted(false);
    setBustedTile(null);
    syncPlayerState(activePlayer)
      .then((loaded) => {
        if (
          loaded &&
          loaded.status === GameStatus.PendingReveal &&
          useSession &&
          sessionBalance >= MIN_SESSION_ETH
        ) {
          setBusyTile(loaded.pendingTile);
          resolvePending(loaded, loaded.pendingTile, getOrCreateSessionWallet()).catch(
            () => setBusyTile(null)
          );
        }
      })
      .catch(() => {});
  }, [activePlayer, useSession, sessionBalance, syncPlayerState, resolvePending]);

  const connectWallet = useCallback(async () => {
    setError(null);
    try {
      const ethereum = (window as any).ethereum;
      if (!ethereum) throw new Error("No wallet detected.");
      const accounts: string[] = await ethereum.request({
        method: "eth_requestAccounts",
      });
      await ensureSepoliaNetwork(ethereum);
      const addr = ethers.getAddress(accounts[0]);
      setAccount(addr);
      await refreshBalances(addr);
      if (!useSession) await syncPlayerState(addr);
    } catch (err: any) {
      setError(friendlyError(err, "Could not connect wallet."));
    }
  }, [refreshBalances, syncPlayerState, useSession]);

  useEffect(() => {
    const ethereum = (window as any).ethereum;
    if (!ethereum) return;
    ethereum
      .request({ method: "eth_accounts" })
      .then((accs: string[]) => {
        if (accs?.[0]) {
          const addr = ethers.getAddress(accs[0]);
          setAccount(addr);
          refreshBalances(addr).catch(() => {});
        }
      })
      .catch(() => {});
  }, [refreshBalances]);

  const handleFundSession = async () => {
    setError(null);
    setButtonTask("Topping up...");
    try {
      const signer = await getMainSigner();
      const mainAddr = await signer.getAddress();
      setAccount(mainAddr);
      const sw = getOrCreateSessionWallet();
      const tx = await signer.sendTransaction({
        to: sw.address,
        value: ethers.parseEther("0.01"),
      });
      await tx.wait();
      await refreshBalances(mainAddr);
      setUseSession(true);
    } catch (err: any) {
      setError(friendlyError(err, "Top up canceled."));
    } finally {
      setButtonTask(null);
    }
  };

  const handleWithdrawSession = async () => {
    if (!account) {
      setError("Connect your wallet first to withdraw.");
      return;
    }
    setError(null);
    setButtonTask("Withdrawing...");
    try {
      if (bgResolveRef.current) await bgResolveRef.current;
      await sweepSessionWallet(account);
      await refreshBalances(account);
      setUseSession(false);
    } catch (err: any) {
      setError(friendlyError(err, "Could not withdraw balance."));
    } finally {
      setButtonTask(null);
    }
  };

  const handleStartGame = async () => {
    setError(null);
    setButtonTask("Opening Vault...");
    try {
      if (bgResolveRef.current) await bgResolveRef.current;
      setRevealedBoardMask(null);
      setOptimisticSafeTiles([]);
      setOptimisticBusted(false);
      setBustedTile(null);
      const signer = await getActiveSigner();
      const addr = await signer.getAddress();
      if (!useSession) setAccount(addr);
      const contract = getContract(signer);
      const tx = await contract.startGame(difficulty);
      await tx.wait();
      await Promise.all([syncPlayerState(addr, signer), refreshBalances()]);
    } catch (err: any) {
      setError(friendlyError(err, "Could not open a new vault."));
    } finally {
      setButtonTask(null);
    }
  };

  const handlePickTile = async (tileIndex: number) => {
    if (!game || isBusy || !isRoundLive) return;
    if (((game.revealedMask >> tileIndex) & 1) === 1) return;
    if (optimisticSafeTiles.includes(tileIndex)) return;

    setError(null);
    setBusyTile(tileIndex);
    try {
      if (bgResolveRef.current) await bgResolveRef.current;
      const signer = await getActiveSigner();
      const addr = await signer.getAddress();
      const contract = getContract(signer);

      const pickTx = await contract.pickTile(game.gameId, tileIndex);
      await pickTx.wait();

      const pendingGame = await syncPlayerState(addr, signer);
      if (pendingGame && pendingGame.status === GameStatus.PendingReveal) {
        await resolvePending(pendingGame, tileIndex, signer);
      } else {
        setBusyTile(null);
      }
    } catch (err: any) {
      setBusyTile(null);
      setError(friendlyError(err, "Could not open that vault. Try again."));
    }
  };

  const handleResumePending = async () => {
    if (!game || !isPendingOnchain || isBusy) return;
    setError(null);
    setBusyTile(game.pendingTile);
    try {
      const signer = await getActiveSigner();
      await resolvePending(game, game.pendingTile, signer);
    } catch (err: any) {
      setBusyTile(null);
      setError(friendlyError(err, "Could not finish unlocking. Try again."));
    }
  };

  const handleCashOut = async () => {
    if (!game || isBusy || !isRoundLive || effectiveSafeCount === 0) return;
    setError(null);
    setButtonTask("Cashing Out...");
    try {
      if (bgResolveRef.current) await bgResolveRef.current;
      const signer = await getActiveSigner();
      const addr = await signer.getAddress();
      const contract = getContract(signer);
      const tx = await contract.cashOut(game.gameId);
      await tx.wait();
      const [updated] = await Promise.all([
        syncPlayerState(addr, signer),
        refreshBalances(),
      ]);
      const handle = updated?.boardHandle ?? game.boardHandle;
      if (handle) revealFullBoard(handle);
    } catch (err: any) {
      setError(friendlyError(err, "Cash out failed. Try again."));
    } finally {
      setButtonTask(null);
    }
  };

  const getTileStatus = (index: number): TileVisualStatus => {
    if (busyTile === index) return "pending";
    if (bustedTile === index) return "trap";
    if (optimisticSafeTiles.includes(index)) return "safe";
    if (!game) return "locked";
    if (
      !optimisticBusted &&
      game.status === GameStatus.PendingReveal &&
      game.pendingTile === index
    ) {
      return "pending";
    }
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
  const hasSessionFunds = sessionBalance >= MIN_SESSION_ETH;

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="top-left">
          <button type="button" className="btn-pill wallet-pill" onClick={connectWallet}>
            {account ? (
              <>
                <span className="eth-badge">{formatEthShort(walletBalance)} ETH</span>
                <span>{shortAddr(account)}</span>
              </>
            ) : (
              "Connect"
            )}
          </button>
        </div>

        <div className="brand">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M3 5L9.5 19L12 13.5L14.5 19L21 5" stroke="#FF6AA6" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M7.5 5L12 14.5L16.5 5" stroke="#E83B7F" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <h1>Velvet Vault</h1>
        </div>

        <div className="top-right">
          <button type="button" className="btn-pill" onClick={() => setShowRules(true)}>
            Rules
          </button>
        </div>
      </header>

      <main className="layout">
        <section className="card controls-stack">
          <div className="stat-grid">
            <div className="stat-cell">
              <div className="stat-label">Multiplier</div>
              <div className="stat-val">
                {optimisticBusted || game?.status === GameStatus.Busted
                  ? "0.00x"
                  : formatMultiplier(multiplierBps)}
              </div>
            </div>
            <div className="stat-cell">
              <div className="stat-label">Best Run</div>
              <div className="stat-val">{formatMultiplier(highScoreBps)}</div>
            </div>
          </div>

          <div className="fast-bar">
            <div className="fast-info">
              <span className="fast-title">
                <span className={`fast-dot ${useSession && hasSessionFunds ? "on" : ""}`} />
                Instant Play
              </span>
              <span className="fast-bal">
                Play Balance: {formatEthShort(sessionBalance)} ETH
              </span>
            </div>
            <div className="fast-actions">
              {hasSessionFunds && (
                <button
                  type="button"
                  className={`btn-mini ${useSession ? "on" : ""}`}
                  disabled={isBusy}
                  onClick={() => setUseSession((v) => !v)}
                >
                  {useSession ? "ON" : "OFF"}
                </button>
              )}
              <button
                type="button"
                className="btn-mini"
                disabled={isBusy}
                onClick={handleFundSession}
              >
                +0.01
              </button>
              {sessionBalance > ethers.parseEther("0.0003") && (
                <button
                  type="button"
                  className="btn-mini"
                  disabled={isBusy}
                  onClick={handleWithdrawSession}
                >
                  Withdraw
                </button>
              )}
            </div>
          </div>

          <div>
            <div className="section-label">Difficulty Tier</div>
            <div className="tier-grid">
              {DIFFICULTIES.map((tier) => (
                <button
                  key={tier.id}
                  type="button"
                  disabled={isRoundLive || isBusy}
                  className={`tier-btn ${difficulty === tier.id ? "selected" : ""}`}
                  onClick={() => setDifficulty(tier.id)}
                >
                  <span className="tier-name">{tier.name}</span>
                  <span className="tier-meta">{tier.trapRate} · {tier.step}</span>
                </button>
              ))}
            </div>
          </div>

          {error && <div className="error-box">{error}</div>}

          {!activePlayer ? (
            <button type="button" className="btn-primary" onClick={connectWallet}>
              Connect Wallet
            </button>
          ) : isPendingOnchain ? (
            <button
              type="button"
              className="btn-primary"
              disabled={isBusy}
              onClick={handleResumePending}
            >
              {busyTile !== null ? "Unlocking..." : `Open Vault #${game.pendingTile + 1}`}
            </button>
          ) : isRoundLive ? (
            <button
              type="button"
              className="btn-cashout"
              disabled={isBusy || effectiveSafeCount === 0}
              onClick={handleCashOut}
            >
              {buttonTask ??
                (effectiveSafeCount > 0
                  ? `Cash Out ${formatMultiplier(multiplierBps)}`
                  : "Pick a Vault")}
            </button>
          ) : (
            <button
              type="button"
              className="btn-primary"
              disabled={isBusy}
              onClick={handleStartGame}
            >
              {buttonTask ?? "Start New Vault"}
            </button>
          )}

          {isRoundOver && revealedBoardMask === null && game?.boardHandle && (
            <button
              type="button"
              className="btn-secondary"
              disabled={isBusy}
              onClick={() => revealFullBoard(game.boardHandle)}
            >
              Reveal All Traps
            </button>
          )}
        </section>

        <section className="card">
          <div className="board-head">
            <div className="board-title">
              {game ? `Vault #${game.gameId.toString()}` : "Vault #1"}
            </div>
            <div className="board-sub">
              {isRoundLive
                ? `${activeTier.name} · ${effectiveSafeCount} cleared`
                : isRoundOver
                  ? optimisticBusted || game?.status === GameStatus.Busted
                    ? "Trap triggered"
                    : `Cashed out at ${formatMultiplier(multiplierBps)}`
                  : "Pick a tier to play"}
            </div>
          </div>

          <div className="vault-grid">
            {Array.from({ length: 25 }, (_, i) => {
              const status = getTileStatus(i);
              const tileDisabled =
                !isRoundLive ||
                isPendingOnchain ||
                isBusy ||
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
            <span>{game ? `Round #${game.gameId.toString()}` : "Velvet Vault"}</span>
            <span>·</span>
            <a
              href={`${ETHERSCAN_BASE}/address/${CONTRACT_ADDRESS}`}
              target="_blank"
              rel="noreferrer"
            >
              Fairness Proof ↗
            </a>
          </div>
        </section>
      </main>

      {showRules && (
        <div className="modal-backdrop" onClick={() => setShowRules(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h2>How to Play</h2>
              <button type="button" className="btn-pill" onClick={() => setShowRules(false)}>
                Close
              </button>
            </div>
            <ul className="modal-list">
              <li><strong>Instant Play:</strong> Tap +0.01 to top up your Play Balance for smooth, uninterrupted rounds. Withdraw any leftover balance anytime.</li>
              <li><strong>Pick a Tier:</strong> Sweet (12.5% traps, 1.12x), Bold (25% traps, 1.30x), or Wild (50% traps, 1.94x).</li>
              <li><strong>Open Vaults:</strong> Safe vaults multiply your payout. Hit a trap and the round ends at 0.00x.</li>
              <li><strong>Cash Out Anytime:</strong> Lock in your multiplier after clearing at least one safe vault.</li>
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
