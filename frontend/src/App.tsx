import Leaderboard from "./components/Leaderboard";
import WinCardModal from "./components/WinCardModal";
import { useCallback, useEffect, useRef, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { ethers } from "ethers";
import {
  useCreateWallet,
  usePrivy,
  useSendTransaction,
  useWallets,
} from "@privy-io/react-auth";
import {
  CONTRACT_ADDRESS,
  DIFFICULTIES,
  ETHERSCAN_BASE,
  MIN_BET_ETH,
  MIN_SAFE_CASHOUT,
  SEPOLIA_CHAIN_ID,
  VELVET_VAULT_IFACE,
  type GameState,
  GameStatus,
  formatEthShort,
  formatMultiplier,
  getReadContract,
  getSepoliaProvider,
} from "./contract";
import { getFheInstance, publicDecryptHandle } from "./fhe";
import { type TileVisualStatus, VaultTile } from "./components/VaultTile";
import { VaultMascot } from "./components/VaultMascot";
import { type RecentRun, RecentRuns } from "./components/RecentRuns";
import { isSoundMuted, playCashout, playClick, playSafe, playTrap, setSoundMuted } from "./sound";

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

interface RawGameTuple {
  0: string;
  1: bigint;
  2: bigint | number;
  3: bigint | number;
  4: bigint | number;
  5: bigint | number;
  6: bigint | number;
  7: string;
  8: string;
  player?: string;
  betAmount?: bigint;
  revealedMask?: bigint | number;
  pendingPickMask?: bigint | number;
  difficulty?: bigint | number;
  safeCount?: bigint | number;
  status?: bigint | number;
  boardHandle?: string;
  pendingResultHandle?: string;
}

function friendlyError(err: unknown, fallback: string): string {
  const e = err as { shortMessage?: string; message?: string; code?: number } | null;
  const msg = String(e?.shortMessage || e?.message || "").toLowerCase();
  if (msg.includes("rejected") || msg.includes("denied") || e?.code === 4001) {
    return "Action canceled.";
  }
  if (msg.includes("house bankroll")) {
    return "Wager exceeds house pool limit. Lower your bet.";
  }
  if (msg.includes("bet too low")) {
    return `Minimum wager is ${MIN_BET_ETH} ETH.`;
  }
  if (msg.includes("insufficient funds") || msg.includes("too low")) {
    return "Not enough Sepolia ETH. Tap your balance to deposit.";
  }
  if (msg.includes("network") || msg.includes("timeout") || msg.includes("fetch")) {
    return "Connection hiccup. Tap again to retry.";
  }
  return fallback;
}

const GAS_BUFFER = ethers.parseEther("0.0004");


function formatCompactEth(wei: bigint): string {
  const num = Number(ethers.formatEther(wei));
  if (!Number.isFinite(num) || num <= 0) return "0";
  if (num >= 1) return num.toFixed(4).replace(/\.?0+$/, "");
  if (num >= 0.001) return num.toFixed(5).replace(/\.?0+$/, "");
  return num.toFixed(6).replace(/\.?0+$/, "");
}

function formatUsd(wei: bigint, ethUsd: number): string {
  const usd = Number(ethers.formatEther(wei)) * ethUsd;
  if (!Number.isFinite(usd) || usd <= 0) return "$0.00";
  if (usd < 0.01) return "<$0.01";
  return `$${usd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export default function App() {
  const { ready, authenticated, user, login, logout, exportWallet } = usePrivy();
  const { wallets, ready: walletsReady } = useWallets();
  const { createWallet } = useCreateWallet();
  const { sendTransaction } = useSendTransaction();

  const embeddedWallet = wallets.find((w) => w.walletClientType === "privy");
  const playerAddress = embeddedWallet?.address ?? null;

  const [balance, setBalance] = useState<bigint>(0n);
  const [houseMaxBet, setHouseMaxBet] = useState<bigint>(ethers.parseEther("0.004"));

  const [betInput, setBetInput] = useState<string>("0.001");
  const [betCurrency, setBetCurrency] = useState<"ETH" | "USD">("ETH");
  const [ethUsdPrice, setEthUsdPrice] = useState<number | null>(null);

  useEffect(() => {
    let active = true;
    const fetchPrice = async () => {
      try {
        const res = await fetch("https://api.coinbase.com/v2/prices/ETH-USD/spot");
        if (res.ok) {
          const data = await res.json();
          const price = parseFloat(data?.data?.amount);
          if (active && Number.isFinite(price) && price > 0) {
            setEthUsdPrice(price);
            return;
          }
        }
      } catch {}
      try {
        const res = await fetch("https://api.coingecko.com/api/v3/simple/price?ids=ethereum&vs_currencies=usd");
        if (res.ok) {
          const data = await res.json();
          const price = Number(data?.ethereum?.usd);
          if (active && Number.isFinite(price) && price > 0) {
            setEthUsdPrice(price);
          }
        }
      } catch {}
    };
    fetchPrice();
    const id = window.setInterval(fetchPrice, 60000);
    return () => {
      active = false;
      window.clearInterval(id);
    };
  }, []);

  const switchBetCurrency = (next: "ETH" | "USD") => {
    if (next === betCurrency) return;
    if (next === "USD" && !ethUsdPrice) return;
    const curr = parseFloat(betInput);
    if (ethUsdPrice && Number.isFinite(curr) && curr > 0) {
      if (next === "USD") {
        setBetInput((curr * ethUsdPrice).toFixed(2));
      } else {
        setBetInput(Number((curr / ethUsdPrice).toFixed(5)).toString());
      }
    }
    setBetCurrency(next);
  };
  const [difficulty, setDifficulty] = useState<number>(0);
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
  const [isDealing, setIsDealing] = useState(false);
  const [extractDisplayEth, setExtractDisplayEth] = useState("0.0000");
  const prevTaskRef = useRef<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [showRules, setShowRules] = useState(false);
  const [winPopup, setWinPopup] = useState<{ mult: string; payout: string; tier: string; safeMask?: number; gameId?: string } | null>(null);
  const [showWinCard, setShowWinCard] = useState(false);
  const [nextMultiplierBps, setNextMultiplierBps] = useState<bigint>(0n);
  const [fxState, setFxState] = useState<"idle" | "win" | "bust">("idle");
  const [stageStep, setStageStep] = useState<number>(0);
  const [recentRuns, setRecentRuns] = useState<RecentRun[]>([]);
  const [muted, setMuted] = useState<boolean>(() => isSoundMuted());
  const toggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      setSoundMuted(next);
      return next;
    });
  }, []);
  const [showCashier, setShowCashier] = useState(false);
  const [cashierTab, setCashierTab] = useState<"deposit" | "withdraw">("deposit");
  const [copied, setCopied] = useState(false);
  const [withdrawTo, setWithdrawTo] = useState("");
  const [withdrawAmt, setWithdrawAmt] = useState("");
  const [cashierStatus, setCashierStatus] = useState<string | null>(null);
  const [faucetLoading, setFaucetLoading] = useState(false);

  const [isBgResolving, setIsBgResolving] = useState(false);
  const bgResolveRef = useRef<Promise<boolean> | null>(null);
  const fxTimerRef = useRef<number | null>(null);

  const triggerFx = useCallback((mode: "win" | "bust") => {
    if (fxTimerRef.current) window.clearTimeout(fxTimerRef.current);
    setFxState(mode);
    fxTimerRef.current = window.setTimeout(() => setFxState("idle"), mode === "win" ? 1600 : 700);
  }, []);

  const recordRun = useCallback((run: RecentRun) => {
    setRecentRuns((prev) => [run, ...prev.filter((r) => r.id !== run.id)].slice(0, 8));
  }, []);

  useEffect(() => {
    try { localStorage.removeItem("vv_recent_runs"); } catch {}
    if (!authenticated || !playerAddress) {
      setRecentRuns([]);
      setHighScoreBps(0n);
      return;
    }
    let cancelled = false;
    setRecentRuns([]);
    (async () => {
      try {
        const provider = getSepoliaProvider();
        const contract = getReadContract();
        const latest = await provider.getBlockNumber();
        const filter = contract.filters.GameStarted(null, playerAddress);
        const endedFilter = contract.filters.GameEnded();
        let logs;
        let fromBlock = Math.max(0, latest - 45000);
        try {
          logs = await contract.queryFilter(filter, fromBlock, latest);
        } catch {
          fromBlock = Math.max(0, latest - 9000);
          logs = await contract.queryFilter(filter, fromBlock, latest);
        }
        const payoutByGame = new Map<string, bigint>();
        try {
          const endedLogs = await contract.queryFilter(endedFilter, fromBlock, latest);
          for (const el of endedLogs) {
            if ("args" in el && el.args) {
              payoutByGame.set(String(el.args[0]), BigInt(el.args[3]));
            }
          }
        } catch {}
        const gameIds = logs
          .map((l) => ("args" in l && l.args ? (l.args[0] as bigint) : null))
          .filter((id): id is bigint => id !== null)
          .slice(-12)
          .reverse();
        const fetched = await Promise.all(
          gameIds.map(async (gid): Promise<RecentRun | null> => {
            try {
              const g = await contract.getGame(gid);
              const status = Number(g.status);
              if (status !== GameStatus.Busted && status !== GameStatus.CashedOut) return null;
              const diff = Number(g.difficulty);
              const safeCount = Number(g.safeCount);
              const betAmount = BigInt(g.betAmount);
              if (status === GameStatus.CashedOut) {
                const bps = BigInt(await contract.calculateMultiplierBps(diff, safeCount));
                const payoutWei = payoutByGame.get(gid.toString()) ?? (betAmount * bps) / 10000n;
                return {
                  id: gid.toString(),
                  tier: DIFFICULTIES[diff]?.name ?? "Vault",
                  wagerEth: formatEthShort(betAmount),
                  payoutEth: formatEthShort(payoutWei),
                  multiplier: formatMultiplier(bps),
                  safeCount,
                  outcome: "win",
                  ts: Number(gid),
                };
              }
              return {
                id: gid.toString(),
                tier: DIFFICULTIES[diff]?.name ?? "Vault",
                wagerEth: formatEthShort(betAmount),
                payoutEth: "0",
                multiplier: "0.00x",
                safeCount,
                outcome: "bust",
                ts: Number(gid),
              };
            } catch {
              return null;
            }
          })
        );
        if (!cancelled) {
          setRecentRuns(fetched.filter((r): r is RecentRun => r !== null).slice(0, 8));
        }
      } catch {}
    })();
    return () => {
      cancelled = true;
    };
  }, [authenticated, playerAddress]);

  const isBusy = buttonTask !== null || busyMask !== 0;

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
    !isBgResolving;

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
  }, []);

  useEffect(() => {
    if (buttonTask === null && busyMask === 0) {
      setStageStep(0);
      return;
    }
    setStageStep(0);
    const id = window.setInterval(() => setStageStep((s) => Math.min(s + 1, 2)), 3600);
    return () => window.clearInterval(id);
  }, [buttonTask, busyMask]);

  useEffect(() => {
    if (!isRoundLive || !game || effectiveSafeCount >= 25) {
      setNextMultiplierBps(0n);
      return;
    }
    let cancelled = false;
    getReadContract()
      .calculateMultiplierBps(game.difficulty, effectiveSafeCount + 1)
      .then((m: bigint) => {
        if (!cancelled) setNextMultiplierBps(BigInt(m));
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [isRoundLive, game, effectiveSafeCount]);


  const sendSilentTx = useCallback(
    async (tx: { to: string; data?: string; value?: bigint }) => {
      if (!playerAddress) throw new Error("Account wallet is still loading.");
      const { hash } = await sendTransaction(
        {
          to: tx.to,
          data: tx.data,
          value: tx.value,
          chainId: SEPOLIA_CHAIN_ID,
        },
        {
          uiOptions: { showWalletUIs: false },
          address: playerAddress,
        }
      );
      const provider = getSepoliaProvider();
      const deadline = Date.now() + 120_000;
      let receipt = await provider.getTransactionReceipt(hash);
      while (!receipt && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 600));
        receipt = await provider.getTransactionReceipt(hash);
      }
      if (!receipt) {
        receipt = await provider.waitForTransaction(hash, 1);
      }
      if (receipt && receipt.status === 0) {
        throw new Error("Transaction reverted onchain.");
      }
      return { hash, receipt };
    },
    [playerAddress, sendTransaction]
  );

  const refreshBalances = useCallback(async (addr?: string | null) => {
    const target = addr ?? playerAddress;
    const provider = getSepoliaProvider();
    const contract = getReadContract();

    const [bal, maxB] = await Promise.all([
      target ? provider.getBalance(target).catch(() => 0n) : Promise.resolve(0n),
      contract.maxBet().catch(() => ethers.parseEther("0.004")),
    ]);
    setBalance(bal);
    setHouseMaxBet(BigInt(maxB));
  }, [playerAddress]);

  useEffect(() => {
    if (!showCashier || !playerAddress) return;
    refreshBalances(playerAddress);
    const id = window.setInterval(() => refreshBalances(playerAddress), 5000);
    return () => window.clearInterval(id);
  }, [showCashier, playerAddress, refreshBalances]);
  const parseGameTuple = (id: bigint, raw: RawGameTuple): GameState => ({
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

  const syncPlayerState = useCallback(async (addr: string, restoreBoard = true, restoreCompleted = true, expectedGameId?: bigint) => {
    const contract = getReadContract();
    const [activeId, best] = await Promise.all([
      expectedGameId !== undefined ? Promise.resolve(expectedGameId) : contract.activeGameOf(addr),
      contract.highScoreBps(addr),
    ]);
    setHighScoreBps(BigInt(best));

    if (!restoreBoard) {
      setGame(null);
      setMultiplierBps(10000n);
      return null;
    }

    const id = BigInt(activeId);
    if (id === 0n) {
      setGame(null);
      setMultiplierBps(10000n);
      return null;
    }

    let raw = await contract.getGame(id);
    if (expectedGameId !== undefined) {
      for (let attempt = 0; attempt < 8 && Number(raw.status ?? raw[6]) === GameStatus.None; attempt++) {
        await new Promise((r) => setTimeout(r, 600));
        raw = await contract.getGame(id);
      }
    }
    const parsed = parseGameTuple(id, raw);
    if (
      !restoreCompleted &&
      (parsed.status === GameStatus.Busted || parsed.status === GameStatus.CashedOut)
    ) {
      setGame(null);
      setMultiplierBps(10000n);
      return null;
    }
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
  }, []);

  const revealFullBoard = useCallback(async (boardHandle: string) => {
    try {
      const { clearValue } = await publicDecryptHandle(boardHandle);
      setRevealedBoardMask(Number(BigInt(clearValue as bigint | number | string)));
    } catch {
      // User can tap Reveal All Traps if needed
    }
  }, []);

  const resolvePending = useCallback(
    async (currentGame: GameState, pickMask: number) => {
      const { clearValue, decryptionProof } = await publicDecryptHandle(
        currentGame.pendingResultHandle
      );
      const trapMask = Number(BigInt(clearValue as bigint | number | string));
      const pickedIndices = maskToIndices(pickMask);
      const trapIndices = maskToIndices(trapMask);
      const safeIndices = pickedIndices.filter((i) => !trapIndices.includes(i));
      const busted = trapMask !== 0;

      setBusyMask(0);
      setSelectedTiles([]);

      if (safeIndices.length > 0) {
        setOptimisticSafeTiles((prev) => Array.from(new Set([...prev, ...safeIndices])));
      }

      if (busted) {
        setOptimisticTrapTiles((prev) => Array.from(new Set([...prev, ...trapIndices])));
        setOptimisticBusted(true);
        setMultiplierBps(0n);
        playTrap();
        triggerFx("bust");
        recordRun({
          id: currentGame.gameId.toString(),
          tier: DIFFICULTIES[currentGame.difficulty]?.name ?? "Vault",
          wagerEth: formatEthShort(currentGame.betAmount),
          payoutEth: "0",
          multiplier: "0.00x",
          safeCount: currentGame.safeCount,
          outcome: "bust",
          ts: Date.now(),
        });
      } else {
        if (safeIndices.length > 0) playSafe(currentGame.safeCount + safeIndices.length);
        getReadContract()
          .calculateMultiplierBps(
            currentGame.difficulty,
            currentGame.safeCount + pickedIndices.length
          )
          .then((m: bigint) => setMultiplierBps(BigInt(m)))
          .catch(() => {});
      }

      setIsBgResolving(true);
      const settlePromise = (async () => {
        try {
          const data = VELVET_VAULT_IFACE.encodeFunctionData("resolvePick", [
            currentGame.gameId,
            trapMask,
            decryptionProof,
          ]);
          await sendSilentTx({ to: CONTRACT_ADDRESS, data });

          if (playerAddress) {
            const [updated] = await Promise.all([
              syncPlayerState(playerAddress),
              refreshBalances(playerAddress),
            ]);
            setOptimisticSafeTiles((prev) =>
              prev.filter((t) => !pickedIndices.includes(t))
            );
            if (busted) {
              setOptimisticBusted(false);
              setMultiplierBps(0n);
              const handle = updated?.boardHandle ?? currentGame.boardHandle;
              if (handle) revealFullBoard(handle);
            }
          }
          return true;
        } catch (err: unknown) {
          setOptimisticSafeTiles((prev) =>
            prev.filter((t) => !pickedIndices.includes(t))
          );
          setOptimisticTrapTiles((prev) =>
            prev.filter((t) => !trapIndices.includes(t))
          );
          setOptimisticBusted(false);
          setError(friendlyError(err, "Onchain reveal failed. Tap Finish Pending Reveal to retry."));
          if (playerAddress) {
            await syncPlayerState(playerAddress).catch(() => {});
          }
          return false;
        } finally {
          bgResolveRef.current = null;
          setIsBgResolving(false);
        }
      })();

      bgResolveRef.current = settlePromise;
    },
    [playerAddress, recordRun, refreshBalances, revealFullBoard, sendSilentTx, syncPlayerState, triggerFx]
  );

  useEffect(() => {
    if (!playerAddress) {
      setGame(null);
      setBalance(0n);
      return;
    }
    setRevealedBoardMask(null);
    setOptimisticSafeTiles([]);
    setOptimisticTrapTiles([]);
    setOptimisticBusted(false);
    setSelectedTiles([]);

    refreshBalances(playerAddress).catch(() => {});
    syncPlayerState(playerAddress, true, false)
      .then((loaded) => {
        if (
          loaded &&
          loaded.status === GameStatus.PendingReveal &&
          loaded.pendingPickMask !== 0
        ) {
          setBusyMask(loaded.pendingPickMask);
          resolvePending(loaded, loaded.pendingPickMask).catch(() => setBusyMask(0));
        }
      })
      .catch(() => {});
  }, [playerAddress, refreshBalances, syncPlayerState, resolvePending]);

  const adjustBet = (mode: "half" | "double" | "max") => {
    const maxUserWei = balance > GAS_BUFFER ? balance - GAS_BUFFER : 0n;
    const capWei = maxUserWei < houseMaxBet ? maxUserWei : houseMaxBet;
    const capEth = Math.max(MIN_BET_ETH, Number(ethers.formatEther(capWei)));

    if (betCurrency === "USD" && ethUsdPrice) {
      const minUsd = MIN_BET_ETH * ethUsdPrice;
      const capUsd = capEth * ethUsdPrice;
      const curr = parseFloat(betInput) || minUsd;
      let next = curr;
      if (mode === "half") next = Math.max(minUsd, curr / 2);
      if (mode === "double") next = Math.min(capUsd, curr * 2);
      if (mode === "max") next = capUsd;
      setBetInput(next.toFixed(2));
      return;
    }

    const curr = parseFloat(betInput) || MIN_BET_ETH;
    let next = curr;
    if (mode === "half") next = Math.max(MIN_BET_ETH, curr / 2);
    if (mode === "double") next = Math.min(capEth, curr * 2);
    if (mode === "max") next = capEth;

    setBetInput(Number(next.toFixed(4)).toString());
  };

  const handleStartGame = async () => {
    setError(null);
    if (!authenticated) {
      login();
      return;
    }
    if (!playerAddress) {
      setError("Setting up your account wallet...");
      return;
    }

    const rawNum = parseFloat(betInput);
    const parsedNum = betCurrency === "USD" && ethUsdPrice ? rawNum / ethUsdPrice : rawNum;
    if (!Number.isFinite(parsedNum) || parsedNum < MIN_BET_ETH) {
      setError(
        betCurrency === "USD" && ethUsdPrice
          ? `Minimum wager is $${(MIN_BET_ETH * ethUsdPrice).toFixed(2)}.`
          : `Minimum wager is ${MIN_BET_ETH} ETH.`
      );
      return;
    }
    const betWei = ethers.parseEther(parsedNum.toFixed(6));
    if (betWei > houseMaxBet) {
      setError(
        betCurrency === "USD" && ethUsdPrice
          ? `Max wager right now is ${formatUsd(houseMaxBet, ethUsdPrice)}.`
          : `Max wager right now is ${formatEthShort(houseMaxBet)} ETH.`
      );
      return;
    }
    if (balance < betWei + GAS_BUFFER) {
      setShowCashier(true);
      setCashierTab("deposit");
      setError("Deposit Sepolia ETH to your account balance to play.");
      return;
    }

    setButtonTask("Opening Vault...");
    try {
      if (bgResolveRef.current) {
        const settled = await bgResolveRef.current;
        if (!settled) return;
      }
      setRevealedBoardMask(null);
      setOptimisticSafeTiles([]);
      setOptimisticTrapTiles([]);
      setOptimisticBusted(false);
      setSelectedTiles([]);

      setWinPopup(null);
      const data = VELVET_VAULT_IFACE.encodeFunctionData("startGame", [difficulty]);
      const { receipt } = await sendSilentTx({ to: CONTRACT_ADDRESS, data, value: betWei });
      let startedGameId: bigint | undefined;
      if (receipt?.logs) {
        for (const log of receipt.logs) {
          try {
            const parsedLog = VELVET_VAULT_IFACE.parseLog(log);
            if (parsedLog?.name === "GameStarted") {
              startedGameId = BigInt(parsedLog.args[0]);
              break;
            }
          } catch {}
        }
      }
      await Promise.all([
        syncPlayerState(playerAddress, true, true, startedGameId),
        refreshBalances(playerAddress),
      ]);
    } catch (err: unknown) {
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
      if (bgResolveRef.current) {
        const settled = await bgResolveRef.current;
        if (!settled) {
          setBusyMask(0);
          return;
        }
      }
      const data = VELVET_VAULT_IFACE.encodeFunctionData("pickTiles", [
        game.gameId,
        pickMask,
      ]);
      await sendSilentTx({ to: CONTRACT_ADDRESS, data });

      const raw = await getReadContract().getGame(game.gameId);
      const pendingGame = parseGameTuple(game.gameId, raw);
      setGame(pendingGame);

      if (pendingGame.status === GameStatus.PendingReveal) {
        await resolvePending(pendingGame, pickMask);
      } else {
        setBusyMask(0);
      }
    } catch (err: unknown) {
      setBusyMask(0);
      setError(friendlyError(err, "Could not open vault. Try again."));
    }
  };

  const handlePickRandom = () => {
    if (!game || isBusy || !isRoundLive || isPendingOnchain) return;
    const available: number[] = [];
    for (let i = 0; i < 25; i++) {
      if (getTileStatus(i) === "locked") available.push(i);
    }
    if (available.length === 0) return;
    const pick = available[Math.floor(Math.random() * available.length)];
    handleTileClick(pick);
  };

  const handleTileClick = (tileIndex: number) => {
    if (!game || isBusy || !isRoundLive) return;
    if (((game.revealedMask >> tileIndex) & 1) === 1) return;
    if (optimisticSafeTiles.includes(tileIndex)) return;
    playClick();

    setSelectedTiles((prev) =>
      prev.includes(tileIndex)
        ? prev.filter((t) => t !== tileIndex)
        : [...prev, tileIndex]
    );
  };

  const handleResumePending = async () => {
    if (!game || !isPendingOnchain || isBusy) return;
    setError(null);
    setBusyMask(game.pendingPickMask);
    try {
      await resolvePending(game, game.pendingPickMask);
    } catch (err: unknown) {
      setBusyMask(0);
      setError(friendlyError(err, "Could not finish unlocking. Try again."));
    }
  };

  const handleCashOut = async () => {
    if (!game || !playerAddress || isBusy || !isRoundLive || effectiveSafeCount < MIN_SAFE_CASHOUT) return;
    setError(null);
    setButtonTask("Cashing Out...");
    try {
      if (bgResolveRef.current) {
        const settled = await bgResolveRef.current;
        if (!settled) return;
      }
      const data = VELVET_VAULT_IFACE.encodeFunctionData("cashOut", [game.gameId]);
      await sendSilentTx({ to: CONTRACT_ADDRESS, data });
      setButtonTask(null);
      playCashout();
      triggerFx("win");
      setWinPopup({ mult: formatMultiplier(multiplierBps), payout: formatEthShort(currentPayoutWei), tier: DIFFICULTIES[game.difficulty]?.name ?? "Vault", safeMask: game.revealedMask | indicesToMask(optimisticSafeTiles), gameId: game.gameId.toString() });
      recordRun({
        id: game.gameId.toString(),
        tier: DIFFICULTIES[game.difficulty]?.name ?? "Vault",
        wagerEth: formatEthShort(game.betAmount),
        payoutEth: formatEthShort(currentPayoutWei),
        multiplier: formatMultiplier(multiplierBps),
        safeCount: effectiveSafeCount,
        outcome: "win",
        ts: Date.now(),
      });

      const fallbackHandle = game.boardHandle;
      void Promise.all([
        syncPlayerState(playerAddress),
        refreshBalances(playerAddress),
      ]).then(([updated]) => {
        const handle = updated?.boardHandle ?? fallbackHandle;
        if (handle) revealFullBoard(handle);
      }).catch(() => {});
    } catch (err: unknown) {
      setError(friendlyError(err, "Cash out failed. Try again."));
    } finally {
      setButtonTask(null);
    }
  };

  const handleCopyAddress = async () => {
    if (!playerAddress) return;
    await navigator.clipboard.writeText(playerAddress).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleClaimFaucet = async () => {
    if (!playerAddress || faucetLoading) return;
    setFaucetLoading(true);
    setCashierStatus("Sending 0.02 Sepolia ETH...");
    try {
      const res = await fetch("/api/faucet", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ address: playerAddress }),
      });
      const data = await res.json();
      if (!res.ok) {
        setCashierStatus(data.error || "Faucet request failed.");
        return;
      }
      setCashierStatus("0.02 Sepolia ETH sent. Balance updating...");
      setTimeout(() => refreshBalances(playerAddress), 4000);
    } catch {
      setCashierStatus("Network error. Try again.");
    } finally {
      setFaucetLoading(false);
    }
  };

  const handleWithdraw = async () => {
    setCashierStatus(null);
    if (!ethers.isAddress(withdrawTo.trim())) {
      setCashierStatus("Enter a valid 0x destination address.");
      return;
    }
    const amtNum = parseFloat(withdrawAmt);
    if (!Number.isFinite(amtNum) || amtNum <= 0) {
      setCashierStatus("Enter a valid ETH amount.");
      return;
    }
    const amtWei = ethers.parseEther(amtNum.toFixed(6));
    if (amtWei > balance) {
      setCashierStatus("Amount exceeds your balance.");
      return;
    }

    setCashierStatus("Sending withdrawal...");
    try {
      if (bgResolveRef.current) await bgResolveRef.current;
      await sendSilentTx({ to: withdrawTo.trim(), value: amtWei });
      await refreshBalances(playerAddress);
      setWithdrawAmt("");
      setCashierStatus("Withdrawal confirmed.");
    } catch (err: unknown) {
      setCashierStatus(friendlyError(err, "Withdrawal failed."));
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
  const accountLabel =
    user?.email?.address ?? user?.google?.email ?? "Velvet Account";
  useEffect(() => {
    const prev = prevTaskRef.current;
    prevTaskRef.current = buttonTask;
    if (prev === "Opening Vault..." && buttonTask === null && isRoundLive) {
      setIsDealing(true);
      const t = window.setTimeout(() => setIsDealing(false), 1280);
      return () => window.clearTimeout(t);
    }
  }, [buttonTask, isRoundLive]);

  useEffect(() => {
    if (buttonTask !== "Cashing Out...") {
      setExtractDisplayEth("0.0000");
      return;
    }
    const target = Number(ethers.formatEther(currentPayoutWei));
    if (!Number.isFinite(target) || target <= 0) {
      setExtractDisplayEth("0.0000");
      return;
    }
    const start = performance.now();
    const duration = 1350;
    let raf = 0;
    const tick = (now: number) => {
      const p = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - p, 3);
      const val = target * eased;
      setExtractDisplayEth(val >= 0.001 ? val.toFixed(5) : val.toFixed(6));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [buttonTask, currentPayoutWei]);

  return (
    <div className="app-shell">
      <header className="topbar">
        {authenticated ? (
          <button
            type="button"
            className="btn-pill wallet-pill"
            onClick={() => {
              setCashierStatus(null);
              setShowCashier(true);
            }}
            aria-label="Open wallet cashier"
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "8px",
              padding: "4px 5px 4px 11px",
              background: "rgba(26, 11, 22, 0.88)",
              border: "1px solid rgba(255, 255, 255, 0.14)",
              borderRadius: "999px",
            }}
          >
            <span
              style={{
                fontVariantNumeric: "tabular-nums",
                fontWeight: 600,
                fontSize: "0.82rem",
                color: "#f9edf4",
                letterSpacing: "0.01em",
              }}
            >
              {ethUsdPrice ? formatUsd(balance, ethUsdPrice) : `${formatEthShort(balance)} ETH`}
            </span>
            <span
              style={{
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                width: "22px",
                height: "22px",
                borderRadius: "999px",
                background: "linear-gradient(135deg, #ff4d9e, #c81d77)",
                color: "#fff",
              }}
            >
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round">
                <line x1="12" y1="5" x2="12" y2="19" />
                <line x1="5" y1="12" x2="19" y2="12" />
              </svg>
            </span>
          </button>
        ) : (
          <button
            type="button"
            className="btn-pill"
            disabled={!ready}
            onClick={login}
          >
            Sign In
          </button>
        )}

        <div className="vv-brand">
          <svg
            className="vv-logo-mark"
            width="30"
            height="30"
            viewBox="0 0 40 40"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
            aria-hidden="true"
          >
            <defs>
              <linearGradient id="vvPinkHex" x1="6" y1="4" x2="34" y2="36" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#FF5CA8" />
                <stop offset="55%" stopColor="#EC2F84" />
                <stop offset="100%" stopColor="#B8145E" />
              </linearGradient>
            </defs>
            <path d="M20 2.5L35 11.2V28.8L20 37.5L5 28.8V11.2L20 2.5Z" fill="url(#vvPinkHex)" />
            <path d="M20 2.5L35 11.2L20 20L5 11.2L20 2.5Z" fill="#FF9ED0" fillOpacity="0.24" />
            <path d="M35 11.2V28.8L20 37.5V20L35 11.2Z" fill="#5C062D" fillOpacity="0.22" />
            <path d="M10.5 13.5H15.3L20 22.4L24.7 13.5H29.5L20 30.2L10.5 13.5Z" fill="#0D070C" />
            <path d="M20 10.2L23.2 13.5L20 16.8L16.8 13.5L20 10.2Z" fill="#0D070C" />
          </svg>
          <span className="vv-wordmark">VELVET VAULT</span>
        </div>

        <div className="topbar-actions" style={{ display: "flex", alignItems: "center", gap: "8px" }}>
          <button
            type="button"
            className="btn-pill"
            onClick={toggleMute}
            aria-label={muted ? "Unmute audio" : "Mute audio"}
            title={muted ? "Unmute audio" : "Mute audio"}
            style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", paddingInline: "10px" }}
          >
            {muted ? (
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                <line x1="23" y1="9" x2="17" y2="15" />
                <line x1="17" y1="9" x2="23" y2="15" />
              </svg>
            ) : (
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
              </svg>
            )}
          </button>
          <button type="button" className="btn-pill" onClick={() => setShowRules(true)}>
            Rules
          </button>
        </div>
      </header>

      <main className="layout">
        <div className="left-col">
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

          <div className="wager-box">
            <div className="wager-head">
              <div style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}>
                <span>Wager Amount</span>
                <div
                  style={{
                    display: "inline-flex",
                    background: "rgba(255, 255, 255, 0.06)",
                    border: "1px solid rgba(255, 255, 255, 0.1)",
                    borderRadius: "7px",
                    padding: "2px",
                  }}
                >
                  {(["ETH", "USD"] as const).map((unit) => {
                    const active = betCurrency === unit;
                    const disabledUnit = isRoundLive || isBusy || (unit === "USD" && !ethUsdPrice);
                    return (
                      <button
                        key={unit}
                        type="button"
                        disabled={disabledUnit}
                        onClick={() => switchBetCurrency(unit)}
                        style={{
                          border: "none",
                          borderRadius: "5px",
                          padding: "2px 7px",
                          fontSize: "0.7rem",
                          fontWeight: 600,
                          cursor: disabledUnit ? "not-allowed" : "pointer",
                          background: active ? "rgba(255, 77, 158, 0.25)" : "transparent",
                          color: active ? "#ff79b8" : "rgba(249, 237, 244, 0.55)",
                        }}
                      >
                        {unit === "USD" ? "$" : "ETH"}
                      </button>
                    );
                  })}
                </div>
              </div>
              <span className="wager-max-note">
                Max {betCurrency === "USD" && ethUsdPrice ? formatUsd(houseMaxBet, ethUsdPrice) : `${formatEthShort(houseMaxBet)} ETH`}
              </span>
            </div>
            <div className="wager-row">
              <div className="wager-input-wrap">
                <input
                  type="number"
                  step={betCurrency === "USD" ? "0.5" : "0.0001"}
                  min={betCurrency === "USD" && ethUsdPrice ? Number((MIN_BET_ETH * ethUsdPrice).toFixed(2)) : MIN_BET_ETH}
                  disabled={isRoundLive || isBusy}
                  value={
                    isRoundLive && game
                      ? betCurrency === "USD" && ethUsdPrice
                        ? (Number(ethers.formatEther(game.betAmount)) * ethUsdPrice).toFixed(2)
                        : ethers.formatEther(game.betAmount)
                      : betInput
                  }
                  onChange={(e) => setBetInput(e.target.value)}
                  className="wager-input"
                  aria-label={betCurrency === "USD" ? "Wager in USD" : "Wager in ETH"}
                />
                <span className="wager-unit">{betCurrency === "USD" ? "USD" : "ETH"}</span>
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

          {!authenticated ? (
            <button type="button" className="btn-primary" disabled={!ready} onClick={login}>
              Sign In to Play
            </button>
          ) : !playerAddress ? (
            <button type="button" className="btn-primary" disabled={!walletsReady} onClick={() => createWallet().catch((e: unknown) => setError(friendlyError(e, "Could not create wallet.")))}>{walletsReady ? "Setup Account Wallet" : "Loading Wallet..."}</button>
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
              disabled={isBusy || effectiveSafeCount < MIN_SAFE_CASHOUT}
              onClick={handleCashOut}
            >
              {buttonTask ??
                (effectiveSafeCount >= MIN_SAFE_CASHOUT
                  ? `Cash Out ${betCurrency === "USD" && ethUsdPrice ? formatUsd(currentPayoutWei, ethUsdPrice) : `${formatCompactEth(currentPayoutWei)} ETH`} (${formatMultiplier(multiplierBps)})`
                  : "Pick & Unlock a Vault to Cash Out")}
            </button>
          ) : (
            <button
              type="button"
              className="btn-primary"
              disabled={isBusy}
              onClick={handleStartGame}
            >
              {buttonTask ?? (betCurrency === "USD" ? `Bet $${betInput || "0"} & Start` : `Bet ${betInput || "0"} ETH & Start`)}
            </button>
          )}

          {isRoundOver && buttonTask !== "Opening Vault..." && revealedBoardMask === null && game?.boardHandle && (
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
        <RecentRuns runs={recentRuns} />
        </div>

        <section className={`card board-card ${fxState === "win" ? "fx-win" : fxState === "bust" ? "fx-bust" : ""}`}>
          <VaultMascot
            isLive={isRoundLive}
            isOver={isRoundOver}
            isBusted={optimisticBusted || game?.status === GameStatus.Busted}
            isBusy={busyMask !== 0}
            safeCount={effectiveSafeCount}
            task={buttonTask}
          />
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
          </div>

          {fxState === "win" && (
            <div className="win-confetti" aria-hidden="true">
              {Array.from({ length: 14 }, (_, idx) => (
                <span key={idx} className={`confetti-dot c-${idx % 3}`} style={{ left: `${6 + idx * 6.8}%`, animationDelay: `${(idx % 5) * 0.08}s` }} />
              ))}
            </div>
          )}

          {isRoundLive && game && (
            <div className="live-strip">
              {busyMask !== 0 ? (
                <div className="live-cracking" aria-label="Unlocking vaults"><div className="crack-steps" aria-hidden="true">
                    <span className={stageStep >= 0 ? "is-on" : ""} />
                    <span className={stageStep >= 1 ? "is-on" : ""} />
                    <span className={stageStep >= 2 ? "is-on" : ""} />
                  </div></div>
              ) : (
                <div className="live-mult-flow">
                <span className="live-pill">{formatMultiplier(multiplierBps)}</span>
                <span className="live-arrow">→</span>
                <span className="live-next">
                  Next {nextMultiplierBps > 0n ? formatMultiplier(nextMultiplierBps) : activeTier.step}
                  {nextMultiplierBps > 0n && (
                    <em className="live-delta">
                      {" "}(+{formatEthShort(
                        (game.betAmount * nextMultiplierBps) / 10000n > currentPayoutWei
                          ? (game.betAmount * nextMultiplierBps) / 10000n - currentPayoutWei
                          : 0n
                      )} ETH)
                    </em>
                  )}
                </span>
              </div>
              )}
              <button
                type="button"
                className="btn-random"
                disabled={isBusy || isPendingOnchain}
                onClick={handlePickRandom}
              >
                🎲 Random
              </button>
            </div>
          )}

          <div className="vault-grid-wrap">
          <div className={`vault-grid ${buttonTask === "Opening Vault..." ? "is-shuffling" : ""} ${isDealing ? "is-dealing" : ""} ${buttonTask === "Cashing Out..." ? "is-extracting" : ""}`}>
            {Array.from({ length: 25 }, (_, i) => {
              const status = buttonTask === "Opening Vault..." || isDealing ? "locked" : getTileStatus(i);
              const tileDisabled =
                !isRoundLive ||
                isPendingOnchain ||
                isBusy ||
                isDealing ||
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

          {buttonTask === "Cashing Out..." && (
            <div className="vault-extract-overlay" role="status" aria-live="polite">
              <svg className="extract-beams" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
                {Array.from({ length: 25 }, (_, i) => {
                  if (getTileStatus(i) !== "safe") return null;
                  const x = (i % 5) * 20 + 10;
                  const y = Math.floor(i / 5) * 20 + 10;
                  return (
                    <g key={i}>
                      <line x1={x} y1={y} x2={50} y2={50} className="extract-beam-glow" />
                      <line
                        x1={x}
                        y1={y}
                        x2={50}
                        y2={50}
                        className="extract-beam-core"
                        style={{ animationDelay: `${(i % 5) * 0.12}s` }}
                      />
                    </g>
                  );
                })}
              </svg>
              <div className="extract-core">
                <div className="extract-rings" aria-hidden="true">
                  <span className="extract-ring r1" />
                  <span className="extract-ring r2" />
                </div>
                <div className="extract-amount">{extractDisplayEth} ETH</div>
                <div className="stage-bar"><span /></div>
              </div>
            </div>
          )}
          {winPopup && (
            <div className="win-popup-backdrop" onClick={() => setWinPopup(null)}>
              <div className="win-popup-card" role="status" onClick={(e) => e.stopPropagation()}>
                <div className="win-popup-kicker">VAULT CLEARED · {winPopup.tier.toUpperCase()}</div>
                <div className="win-popup-mult">{winPopup.mult}</div>
                <button
                  type="button"
                  className="btn-pill"
                  style={{ marginTop: "0.6rem", borderColor: "var(--pink)", color: "var(--text)" }}
                  onClick={() => setShowWinCard(true)}
                >
                  Share Win Card
                </button>
                <div className="win-popup-payout">+{winPopup.payout} ETH</div>
                <button
                  type="button"
                  className="win-share-btn"
                  onClick={() => {
                    const text = encodeURIComponent(
                      `Cracked ${winPopup.mult} (+${winPopup.payout} ETH) on ${winPopup.tier} mode in Velvet Vault\n\nPlay confidential onchain mines:`
                    );
                    const url = encodeURIComponent(window.location.origin);
                    window.open(`https://x.com/intent/tweet?text=${text}&url=${url}`, "_blank", "noopener,noreferrer");
                  }}
                >
                  Share on X
                </button>
                <div className="win-popup-hint" onClick={() => setWinPopup(null)}>Tap outside to dismiss</div>
              </div>
            </div>
          )}
          </div>

          {isRoundLive && selectedTiles.length > 0 && (
            <div className="batch-bar">
              <button
                type="button"
                className="btn-primary"
                disabled={isBusy}
                onClick={() => submitPickMask(indicesToMask(selectedTiles))}
              >
                {isBusy
                  ? `Unlocking ${selectedTiles.length} Vault${selectedTiles.length > 1 ? "s" : ""}...`
                  : `Unlock ${selectedTiles.length} Vault${selectedTiles.length > 1 ? "s" : ""}`}
              </button>
              {!isBusy && (
                <button
                  type="button"
                  className="btn-pill"
                  disabled={isBusy}
                  onClick={() => setSelectedTiles([])}
                >
                  Clear
                </button>
              )}
            </div>
          )}

          <div className="board-foot">
            <span>{game ? `Round #${game.gameId.toString()}` : "Velvet Vault"}</span>
            {game?.boardHandle && (
              <>
                <span>·</span>
                <span title={game.boardHandle}>
                  FHE {game.boardHandle.slice(0, 8)}…{game.boardHandle.slice(-4)}
                </span>
              </>
            )}
            {revealedBoardMask !== null && (
              <>
                <span>·</span>
                <span title={`25-bit trap mask: ${revealedBoardMask.toString(2).padStart(25, "0")}`}>
                  Mask 0x{revealedBoardMask.toString(16).padStart(7, "0")}
                </span>
              </>
            )}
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

      {showCashier && (
        <div className="modal-backdrop" onClick={() => setShowCashier(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h2>Account Cashier</h2>
              <button type="button" className="btn-pill" onClick={() => setShowCashier(false)}>
                Close
              </button>
            </div>

            <div className="stat-cell">
              <div className="stat-label">{accountLabel}</div>
              <div className="stat-val">
                {formatEthShort(balance)} ETH
                {ethUsdPrice && (
                  <span style={{ fontSize: "0.82rem", color: "rgba(249, 237, 244, 0.58)", marginLeft: "8px", fontWeight: 500 }}>
                    ≈ {formatUsd(balance, ethUsdPrice)}
                  </span>
                )}
              </div>
            </div>

            <div className="cashier-tabs">
              <button
                type="button"
                className={`cashier-tab ${cashierTab === "deposit" ? "active" : ""}`}
                onClick={() => {
                  setCashierTab("deposit");
                  setCashierStatus(null);
                }}
              >
                Deposit
              </button>
              <button
                type="button"
                className={`cashier-tab ${cashierTab === "withdraw" ? "active" : ""}`}
                onClick={() => {
                  setCashierTab("withdraw");
                  setCashierStatus(null);
                }}
              >
                Withdraw
              </button>
            </div>

            {cashierTab === "deposit" ? (
              <>
                {playerAddress && (
                  <div style={{ display: "flex", justifyContent: "center", margin: "4px 0 6px" }}>
                    <div
                      style={{
                        background: "#ffffff",
                        padding: "10px",
                        borderRadius: "14px",
                        border: "1px solid rgba(255, 92, 168, 0.35)",
                        boxShadow: "0 6px 20px rgba(255, 92, 168, 0.14)",
                        display: "inline-flex",
                      }}
                    >
                      <QRCodeSVG
                        value={playerAddress}
                        size={148}
                        bgColor="#ffffff"
                        fgColor="#160711"
                        level="M"
                      />
                    </div>
                  </div>
                )}
                <div className="cashier-field">
                  <span className="cashier-label">Your Sepolia Deposit Address</span>
                  <div className="addr-box">{playerAddress ?? "Generating..."}</div>
                </div>
                <p className="cashier-note">
                  Send Sepolia ETH from any wallet or{" "}
                  <a
                    href="https://cloud.google.com/application/web3/faucet/ethereum/sepolia"
                    target="_blank"
                    rel="noreferrer"
                    style={{ color: "#ff5ca8", textDecoration: "underline" }}
                  >
                    Sepolia Faucet ↗
                  </a>{" "}
                  to this address. Your balance refreshes automatically every few seconds.
                </p>
                {playerAddress && balance < ethers.parseEther("0.02") && (
                  <button
                    type="button"
                    className="btn-primary"
                    disabled={faucetLoading}
                    onClick={handleClaimFaucet}
                    style={{ marginBottom: "8px" }}
                  >
                    {faucetLoading ? "Sending 0.02 ETH..." : "Claim 0.02 Test ETH"}
                  </button>
                )}
                <button type="button" className="btn-primary" onClick={handleCopyAddress}>
                  {copied ? "Address Copied" : "Copy Deposit Address"}
                </button>
              </>
            ) : (
              <>
                <div className="cashier-field">
                  <span className="cashier-label">Destination Address</span>
                  <input
                    type="text"
                    placeholder="0x..."
                    value={withdrawTo}
                    onChange={(e) => setWithdrawTo(e.target.value)}
                    className="cashier-input"
                  />
                </div>
                <div className="cashier-field">
                  <span className="cashier-label">Amount (ETH)</span>
                  <div className="wager-row">
                    <input
                      type="number"
                      step="0.0001"
                      placeholder="0.005"
                      value={withdrawAmt}
                      onChange={(e) => setWithdrawAmt(e.target.value)}
                      className="cashier-input"
                    />
                    <button
                      type="button"
                      className="btn-mini"
                      onClick={() => {
                        const maxSend = balance > GAS_BUFFER ? balance - GAS_BUFFER : 0n;
                        setWithdrawAmt(Number(ethers.formatEther(maxSend)).toFixed(4));
                      }}
                    >
                      Max
                    </button>
                  </div>
                </div>
                {cashierStatus && <p className="cashier-note">{cashierStatus}</p>}
                <button type="button" className="btn-primary" onClick={handleWithdraw}>
                  Withdraw ETH
                </button>
              </>
            )}

            <div className="cashier-foot">
              <button
                type="button"
                className="btn-mini"
                onClick={() => exportWallet().catch(() => {})}
              >
                Export Key
              </button>
              <button
                type="button"
                className="btn-mini"
                onClick={async () => {
                  await logout();
                  setRecentRuns([]);
                  setHighScoreBps(0n);
                  setShowCashier(false);
                }}
              >
                Log Out
              </button>
            </div>
          </div>
        </div>
      )}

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
              <li><strong>Built-In Account Wallet:</strong> Sign in with Email, Google, or Passkey. Your Sepolia wallet is created automatically—no MetaMask popups needed.</li>
              <li><strong>Deposit & Withdraw Anytime:</strong> Tap your ETH balance in the top bar to copy your deposit address or withdraw winnings to any address.</li>
              <li><strong>Select & Unlock:</strong> Tap as many vaults as you want to queue them, then hit <strong>Unlock</strong> to reveal them all at once. Cash out anytime after clearing 1 safe vault.</li>
              <li><strong>Pick a Tier:</strong> Bold (25% traps, 1.30x), Spicy (37.5% traps, 1.56x), Wild (50% traps, 1.94x), or Breaker (75% traps, 3.88x).</li>
            </ul>
            <button type="button" className="btn-primary" onClick={() => setShowRules(false)}>
              Back to Vault
            </button>
          </div>
        </div>
      )}

      <Leaderboard refreshKey={recentRuns.length} />

      {showWinCard && winPopup && (
        <WinCardModal
          mult={winPopup.mult}
          payout={winPopup.payout}
          tier={winPopup.tier}
          safeMask={winPopup.safeMask ?? 0}
          trapMask={revealedBoardMask}
          gameId={winPopup.gameId}
          onClose={() => setShowWinCard(false)}
        />
      )}

      <footer
        style={{
          marginTop: "2rem",
          padding: "0.75rem 1rem 1.25rem",
          textAlign: "center",
          fontSize: "0.75rem",
          color: "rgba(255, 255, 255, 0.45)",
          letterSpacing: "0.01em",
        }}
      >
        This project is not audited, endorsed or operated by Zama. Use at your own risk.
      </footer>
    </div>
  );
}
