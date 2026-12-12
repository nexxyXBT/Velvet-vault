import { useCallback, useEffect, useRef, useState } from "react";
import { ethers } from "ethers";
import {
  CONTRACT_ADDRESS,
  DIFFICULTIES,
  ETHERSCAN_BASE,
  MIN_BET_ETH,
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

function shortAddr(addr: string): string {
  return `${addr.slice(0, 6)}...${addr.slice(-4)}`;
}

function maskToIndices(mask: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < 25; i++) {
    if (((mask >> i) & 1) === 1) out.push(i);
  }
  return out;
}

function indicesToMask(indices: number[]): number {
  return indices.reduce((acc, idx) => acc | (1 << idx), 0);
}

function friendlyError(err: any, fallback: string): string {
  const msg = String(err?.shortMessage || err?.message || "").toLowerCase();
  if (msg.includes("rejected") || msg.includes("denied") || err?.code === 4001) {
    return "Action canceled.";
  }
  if (msg.includes("house bankroll")) {
    return "Wager exceeds house pool limit. Lower your bet.";
  }
  if (msg.includes("bet too low")) {
    return `Minimum wager is ${MIN_BET_ETH} ETH.`;
  }
  if (msg.includes("insufficient funds") || msg.includes("too low")) {
    return "Not enough ETH in balance. Tap +0.01 to top up.";
  }
  if (msg.includes("network") || msg.includes("timeout") || msg.includes("fetch")) {
    return "Connection hiccup. Tap again to retry.";
  }
  return fallback;
}

const MIN_SESSION_ETH = ethers.parseEther("0.0005");
const GAS_BUFFER = ethers.parseEther("0.0004");

export default function App() {
  const [account, setAccount] = useState<string | null>(null);
  const [walletBalance, setWalletBalance] = useState<bigint | null>(null);
  const [sessionAddr, setSessionAddr] = useState<string>("");
  const [sessionBalance, setSessionBalance] = useState<bigint>(0n);
  const [houseMaxBet, setHouseMaxBet] = useState<bigint>(ethers.parseEther("0.004"));
  const [useSession, setUseSession] = useState<boolean>(false);

  const [betInput, setBetInput] = useState<string>("0.001");
  const [difficulty, setDifficulty] = useState<number>(0);
  const [batchMode, setBatchMode] = useState<boolean>(false);
  const [selectedTiles, setSelectedTiles] = useState<number[]>([]);

  const [game, setGame] = useState<GameState | null>(null);
  const [multiplierBps, setMultiplierBps] = useState<bigint>(10000n);
  const [highScoreBps, setHighScoreBps] = useState<bigint>(0n);
  const [revealedBoardMask, setRevealedBoardMask] = useState<number | null>(null);
  const [optimisticSafeTiles, setOptimisticSafeTiles] = useState<number[]>([]);
  const [optimisticTrapTiles, setOptimisticTrapTiles] = useState<number[]>([]);
  const [optimisticBusted, setOptimisticBusted] = useState<boolean>(false);
  const [busyMask, setBusyMask] = useState<number>(0);
  const [buttonTask, setButtonTask] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showRules, setShowRules] = useState(false);

  const bgResolveRef = useRef<Promise<void> | null>(null);

  const isBusy = buttonTask !== null || busyMask !== 0;
  const activePlayer = useSession && sessionAddr ? sessionAddr : account;
  const activeBalance = useSession ? sessionBalance : (walletBalance ?? 0n);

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

  const currentPayoutWei =
    game && !optimisticBusted && game.status !== GameStatus.Busted
      ? (game.betAmount * multiplierBps) / 10000n
      : 0n;

  useEffect(() => {
    getFheInstance().catch(() => {});
    const sw = getOrCreateSessionWallet();
    setSessionAddr(sw.address);
    const provider = getSepoliaProvider();
    const contract = getContract(provider);

    Promise.all([
      provider.getBalance(sw.address).catch(() => 0n),
      contract.maxBet().catch(() => ethers.parseEther("0.004")),
    ]).then(([bal, maxB]) => {
      setSessionBalance(bal);
      setHouseMaxBet(BigInt(maxB));
      if (bal >= MIN_SESSION_ETH) setUseSession(true);
    });
  }, []);

  const refreshBalances = useCallback(
    async (mainAddr?: string | null) => {
      const provider = getSepoliaProvider();
      const sw = getOrCreateSessionWallet();
      const contract = getContract(provider);
      const targetMain = mainAddr !== undefined ? mainAddr : account;

      const [sBal, mBal, maxB] = await Promise.all([
        provider.getBalance(sw.address).catch(() => 0n),
        targetMain
          ? provider.getBalance(targetMain).catch(() => null)
          : Promise.resolve(null),
        contract.maxBet().catch(() => houseMaxBet),
      ]);
      setSessionBalance(sBal);
      setHouseMaxBet(BigInt(maxB));
      if (targetMain) setWalletBalance(mBal);
    },
    [account, houseMaxBet]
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

  const parseGameTuple = (id: bigint, raw: any): GameState => ({
    gameId: id,
    player: raw.player ?? raw[0],
    betAmount: BigInt(raw.betAmount ?? raw[1]),
    revealedMask: Number(raw.revealedMask ?? raw[2]),
    pendingPickMask: Number(raw.pendingPickMask ?? raw[3]),
    difficulty: Number(raw.difficulty ?? raw[4]),
    safeCount: Number(raw.safeCount ?? raw[5]),
    status: Number(raw.status ?? raw[6]),
    boardHandle: raw.boardHandle ?? raw[7],
    pendingResultHandle: raw.pendingResultHandle ?? raw[8],
  });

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
      const parsed = parseGameTuple(id, raw);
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
    async (currentGame: GameState, pickMask: number, signer: ethers.Signer) => {
      const { clearValue, decryptionProof } = await publicDecryptHandle(
        currentGame.pendingResultHandle
      );
      const trapMask = Number(BigInt(clearValue as any));
      const pickedIndices = maskToIndices(pickMask);
      const trapIndices = maskToIndices(trapMask);
      const safeIndices = pickedIndices.filter((i) => !trapIndices.includes(i));
      const busted = trapMask !== 0;

      const contract = getContract(signer);

      // Flip the entire batch immediately once KMS returns
      setBusyMask(0);
      setSelectedTiles([]);

      if (safeIndices.length > 0) {
        setOptimisticSafeTiles((prev) => Array.from(new Set([...prev, ...safeIndices])));
      }

      if (busted) {
        setOptimisticTrapTiles((prev) => Array.from(new Set([...prev, ...trapIndices])));
        setOptimisticBusted(true);
        setMultiplierBps(0n);
      } else {
        contract
          .calculateMultiplierBps(
            currentGame.difficulty,
            currentGame.safeCount + pickedIndices.length
          )
          .then((m) => setMultiplierBps(BigInt(m)))
          .catch(() => {});
      }

      const settlePromise = (async () => {
        try {
          const resolveTx = await contract.resolvePick(
            currentGame.gameId,
            trapMask,
            decryptionProof
          );
          await resolveTx.wait();
          const addr = await signer.getAddress();
          const [updated] = await Promise.all([
            syncPlayerState(addr, signer),
            refreshBalances(),
          ]);
          setOptimisticSafeTiles((prev) => prev.filter((t) => !pickedIndices.includes(t)));
          if (busted) {
            setOptimisticBusted(false);
            setMultiplierBps(0n);
            const handle = updated?.boardHandle ?? currentGame.boardHandle;
            if (handle) revealFullBoard(handle);
          }
        } catch {
          setOptimisticSafeTiles((prev) => prev.filter((t) => !pickedIndices.includes(t)));
          setOptimisticBusted(false);
        } finally {
          bgResolveRef.current = null;
        }
      })();

      bgResolveRef.current = settlePromise;
      if (!useSession) await settlePromise;
    },
    [refreshBalances, revealFullBoard, syncPlayerState, useSession]
  );

  useEffect(() => {
    if (!activePlayer) return;
    setGame(null);
    setRevealedBoardMask(null);
    setOptimisticSafeTiles([]);
    setOptimisticTrapTiles([]);
    setOptimisticBusted(false);
    setSelectedTiles([]);
    syncPlayerState(activePlayer)
      .then((loaded) => {
        if (
          loaded &&
          loaded.status === GameStatus.PendingReveal &&
          loaded.pendingPickMask !== 0 &&
          useSession &&
          sessionBalance >= MIN_SESSION_ETH
        ) {
          setBusyMask(loaded.pendingPickMask);
          resolvePending(
            loaded,
            loaded.pendingPickMask,
            getOrCreateSessionWallet()
          ).catch(() => setBusyMask(0));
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

  const adjustBet = (mode: "half" | "double" | "max") => {
    const curr = parseFloat(betInput) || MIN_BET_ETH;
    const maxUserWei = activeBalance > GAS_BUFFER ? activeBalance - GAS_BUFFER : 0n;
    const capWei = maxUserWei < houseMaxBet ? maxUserWei : houseMaxBet;
    const capEth = Math.max(MIN_BET_ETH, Number(ethers.formatEther(capWei)));

    let next = curr;
    if (mode === "half") next = Math.max(MIN_BET_ETH, curr / 2);
    if (mode === "double") next = Math.min(capEth, curr * 2);
    if (mode === "max") next = capEth;

    setBetInput(Number(next.toFixed(4)).toString());
  };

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
    const parsedNum = parseFloat(betInput);
    if (!Number.isFinite(parsedNum) || parsedNum < MIN_BET_ETH) {
      setError(`Minimum wager is ${MIN_BET_ETH} ETH.`);
      return;
    }
    const betWei = ethers.parseEther(parsedNum.toFixed(6));
    if (betWei > houseMaxBet) {
      setError(`Max wager right now is ${formatEthShort(houseMaxBet)} ETH.`);
      return;
    }

    setButtonTask("Opening Vault...");
    try {
      if (bgResolveRef.current) await bgResolveRef.current;
      setRevealedBoardMask(null);
      setOptimisticSafeTiles([]);
      setOptimisticTrapTiles([]);
      setOptimisticBusted(false);
      setSelectedTiles([]);

      const signer = await getActiveSigner();
      const addr = await signer.getAddress();
      if (!useSession) setAccount(addr);
      const contract = getContract(signer);
      const tx = await contract.startGame(difficulty, { value: betWei });
      await tx.wait();
      await Promise.all([syncPlayerState(addr, signer), refreshBalances()]);
    } catch (err: any) {
      setError(friendlyError(err, "Could not open a new vault."));
    } finally {
      setButtonTask(null);
    }
  };

  const submitPickMask = async (pickMask: number) => {
    if (!game || isBusy || !isRoundLive || pickMask === 0) return;
    setError(null);
    setBusyMask(pickMask);
    try {
      if (bgResolveRef.current) await bgResolveRef.current;
      const signer = await getActiveSigner();
      const contract = getContract(signer);

      const pickTx = await contract.pickTiles(game.gameId, pickMask);
      await pickTx.wait();

      // Single fast RPC read to grab the new handle immediately
      const raw = await contract.getGame(game.gameId);
      const pendingGame = parseGameTuple(game.gameId, raw);
      setGame(pendingGame);

      if (pendingGame.status === GameStatus.PendingReveal) {
        await resolvePending(pendingGame, pickMask, signer);
      } else {
        setBusyMask(0);
      }
    } catch (err: any) {
      setBusyMask(0);
      setError(friendlyError(err, "Could not open vault. Try again."));
    }
  };

  const handleTileClick = (tileIndex: number) => {
    if (!game || isBusy || !isRoundLive) return;
    if (((game.revealedMask >> tileIndex) & 1) === 1) return;
    if (optimisticSafeTiles.includes(tileIndex)) return;

    if (batchMode) {
      setSelectedTiles((prev) => {
        if (prev.includes(tileIndex)) return prev.filter((t) => t !== tileIndex);
        if (prev.length >= 5) return prev;
        return [...prev, tileIndex];
      });
    } else {
      submitPickMask(1 << tileIndex);
    }
  };

  const handleResumePending = async () => {
    if (!game || !isPendingOnchain || isBusy) return;
    setError(null);
    setBusyMask(game.pendingPickMask);
    try {
      const signer = await getActiveSigner();
      await resolvePending(game, game.pendingPickMask, signer);
    } catch (err: any) {
      setBusyMask(0);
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
    if (((busyMask >> index) & 1) === 1) return "pending";
    if (optimisticTrapTiles.includes(index)) return "trap";
    if (optimisticSafeTiles.includes(index)) return "safe";
    if (selectedTiles.includes(index)) return "selected";
    if (!game) return "locked";
    if (
      !optimisticBusted &&
      game.status === GameStatus.PendingReveal &&
      ((game.pendingPickMask >> index) & 1) === 1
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
        <button type="button" className="btn-pill wallet-pill" onClick={connectWallet}>
          {account ? (
            <>
              <span className="eth-badge">{formatEthShort(walletBalance)} ETH</span>
              <span className="wallet-addr">{shortAddr(account)}</span>
            </>
          ) : (
            "Connect"
          )}
        </button>

        <div className="brand">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M3 5L9.5 19L12 13.5L14.5 19L21 5" stroke="#FF6AA6" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M7.5 5L12 14.5L16.5 5" stroke="#E83B7F" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <h1>Velvet Vault</h1>
        </div>

        <button type="button" className="btn-pill" onClick={() => setShowRules(true)}>
          Rules
        </button>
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
                Balance: {formatEthShort(sessionBalance)} ETH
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

          <div className="wager-box">
            <div className="wager-head">
              <span>Wager Amount</span>
              <span className="wager-max-note">Max {formatEthShort(houseMaxBet)} ETH</span>
            </div>
            <div className="wager-row">
              <div className="wager-input-wrap">
                <input
                  type="number"
                  step="0.0001"
                  min={MIN_BET_ETH}
                  disabled={isRoundLive || isBusy}
                  value={isRoundLive && game ? ethers.formatEther(game.betAmount) : betInput}
                  onChange={(e) => setBetInput(e.target.value)}
                  className="wager-input"
                  aria-label="Wager in ETH"
                />
                <span className="wager-unit">ETH</span>
              </div>
              <button
                type="button"
                className="btn-mini"
                disabled={isRoundLive || isBusy}
                onClick={() => adjustBet("half")}
              >
                ½
              </button>
              <button
                type="button"
                className="btn-mini"
                disabled={isRoundLive || isBusy}
                onClick={() => adjustBet("double")}
              >
                2×
              </button>
              <button
                type="button"
                className="btn-mini"
                disabled={isRoundLive || isBusy}
                onClick={() => adjustBet("max")}
              >
                Max
              </button>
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
              {busyMask !== 0 ? "Unlocking..." : "Finish Pending Reveal"}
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
                  ? `Cash Out ${formatEthShort(currentPayoutWei)} ETH (${formatMultiplier(multiplierBps)})`
                  : "Pick a Vault")}
            </button>
          ) : (
            <button
              type="button"
              className="btn-primary"
              disabled={isBusy}
              onClick={handleStartGame}
            >
              {buttonTask ?? `Bet ${betInput || "0"} ETH & Start`}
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
            <div>
              <div className="board-title">
                {game ? `Vault #${game.gameId.toString()}` : "Vault #1"}
              </div>
              <div className="board-sub">
                {isRoundLive
                  ? `${activeTier.name} · ${effectiveSafeCount} cleared`
                  : isRoundOver
                    ? optimisticBusted || game?.status === GameStatus.Busted
                      ? "Trap triggered · Stake lost"
                      : `Won ${formatEthShort(currentPayoutWei)} ETH`
                    : "Set wager & tier to play"}
              </div>
            </div>

            <div className="mode-toggle" role="group" aria-label="Pick mode">
              <button
                type="button"
                className={`mode-btn ${!batchMode ? "active" : ""}`}
                disabled={isBusy}
                onClick={() => {
                  setBatchMode(false);
                  setSelectedTiles([]);
                }}
              >
                1× Tap
              </button>
              <button
                type="button"
                className={`mode-btn ${batchMode ? "active" : ""}`}
                disabled={isBusy}
                onClick={() => setBatchMode(true)}
              >
                Batch (1–5)
              </button>
            </div>
          </div>

          <div className="vault-grid">
            {Array.from({ length: 25 }, (_, i) => {
              const status = getTileStatus(i);
              const tileDisabled =
                !isRoundLive ||
                isPendingOnchain ||
                isBusy ||
                (status !== "locked" && status !== "selected");
              return (
                <VaultTile
                  key={i}
                  index={i}
                  status={status}
                  stepLabel={activeTier.step}
                  disabled={tileDisabled}
                  onClick={() => handleTileClick(i)}
                />
              );
            })}
          </div>

          {batchMode && isRoundLive && selectedTiles.length > 0 && (
            <div className="batch-bar">
              <button
                type="button"
                className="btn-primary"
                disabled={isBusy}
                onClick={() => submitPickMask(indicesToMask(selectedTiles))}
              >
                Crack {selectedTiles.length} Vault{selectedTiles.length > 1 ? "s" : ""}
              </button>
              <button
                type="button"
                className="btn-pill"
                disabled={isBusy}
                onClick={() => setSelectedTiles([])}
              >
                Clear
              </button>
            </div>
          )}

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
              <li><strong>Set Your Wager:</strong> Stake any ETH amount from {MIN_BET_ETH} ETH up to the house max. Hit a trap and your stake goes to the vault; cash out to collect your multiplied payout.</li>
              <li><strong>Instant Play:</strong> Tap +0.01 to top up your Play Balance for popup-free rounds. Withdraw anytime.</li>
              <li><strong>1× Tap or Batch (1–5):</strong> Open vaults one by one, or switch to Batch mode to crack up to 5 vaults at the same time in a single move.</li>
              <li><strong>Pick a Tier:</strong> Sweet (12.5% traps, 1.12x), Bold (25% traps, 1.30x), or Wild (50% traps, 1.94x).</li>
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
