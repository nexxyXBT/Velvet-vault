import { useCallback, useEffect, useState } from "react";
import {
  DIFFICULTIES,
  ETHERSCAN_BASE,
  GameStatus,
  formatEthShort,
  formatMultiplier,
  getReadContract,
  getSepoliaProvider,
} from "../contract";

interface FeedRow {
  gameId: string;
  player: string;
  tier: string;
  outcome: number;
  multiplierBps: bigint;
  payout: bigint;
  txHash: string;
  blockNumber: number;
}

function shortAddr(addr: string): string {
  if (!addr || addr.length < 10) return addr || "—";
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}

export default function Leaderboard({ refreshKey }: { refreshKey?: number }) {
  const [tab, setTab] = useState<"top" | "live">("top");
  const [rows, setRows] = useState<FeedRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);

  const loadFeed = useCallback(async () => {
    setLoading(true);
    setErr(null);
    try {
      const provider = getSepoliaProvider();
      const contract = getReadContract();
      const latest = await provider.getBlockNumber();
      const filter = contract.filters.GameEnded();

      let logs = [];
      try {
        logs = await contract.queryFilter(filter, Math.max(0, latest - 45000), latest);
      } catch {
        logs = await contract.queryFilter(filter, Math.max(0, latest - 9000), latest);
      }

      const recentLogs = logs.slice(-24).reverse();
      const parsed = await Promise.all(
        recentLogs.map(async (log) => {
          try {
            const ev = contract.interface.parseLog(log);
            if (!ev) return null;
            const gameId = BigInt(ev.args[0]);
            const outcome = Number(ev.args[1]);
            const multiplierBps = BigInt(ev.args[2]);
            const payout = BigInt(ev.args[3]);
            const g = await contract.getGame(gameId);
            const player = String(g[0]);
            const difficulty = Number(g[4]);
            return {
              gameId: gameId.toString(),
              player,
              tier: DIFFICULTIES[difficulty]?.name ?? "Vault",
              outcome,
              multiplierBps,
              payout,
              txHash: log.transactionHash,
              blockNumber: log.blockNumber,
            } as FeedRow;
          } catch {
            return null;
          }
        })
      );

      setRows(parsed.filter((r): r is FeedRow => r !== null));
    } catch {
      setErr("Could not load Sepolia activity right now.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadFeed();
  }, [loadFeed, refreshKey]);

  const displayed =
    tab === "top"
      ? [...rows]
          .filter((r) => r.outcome === GameStatus.CashedOut)
          .sort((a, b) =>
            b.multiplierBps !== a.multiplierBps
              ? Number(b.multiplierBps - a.multiplierBps)
              : Number(b.payout - a.payout)
          )
          .slice(0, 8)
      : rows.slice(0, 10);

  return (
    <section
      style={{
        marginTop: "1.5rem",
        background: "var(--panel)",
        border: "1px solid var(--line)",
        borderRadius: "16px",
        padding: "1rem",
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "0.75rem",
          flexWrap: "wrap",
          marginBottom: "0.85rem",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
          <span style={{ fontWeight: 800, fontSize: "0.95rem", letterSpacing: "0.02em" }}>
            Onchain Vault Feed
          </span>
          <span
            style={{
              fontSize: "0.7rem",
              fontFamily: "var(--mono)",
              color: "var(--muted)",
              border: "1px solid var(--line)",
              borderRadius: "999px",
              padding: "2px 8px",
            }}
          >
            SEPOLIA
          </span>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: "0.4rem" }}>
          <button
            type="button"
            onClick={() => setTab("top")}
            style={{
              padding: "5px 12px",
              borderRadius: "999px",
              fontSize: "0.78rem",
              fontWeight: 700,
              cursor: "pointer",
              border: `1px solid ${tab === "top" ? "var(--pink)" : "var(--line)"}`,
              background: tab === "top" ? "rgba(232, 59, 127, 0.2)" : "transparent",
              color: tab === "top" ? "var(--text)" : "var(--muted)",
            }}
          >
            Top Wins
          </button>
          <button
            type="button"
            onClick={() => setTab("live")}
            style={{
              padding: "5px 12px",
              borderRadius: "999px",
              fontSize: "0.78rem",
              fontWeight: 700,
              cursor: "pointer",
              border: `1px solid ${tab === "live" ? "var(--pink)" : "var(--line)"}`,
              background: tab === "live" ? "rgba(232, 59, 127, 0.2)" : "transparent",
              color: tab === "live" ? "var(--text)" : "var(--muted)",
            }}
          >
            Live Feed
          </button>
          <button
            type="button"
            onClick={loadFeed}
            disabled={loading}
            style={{
              padding: "5px 10px",
              borderRadius: "999px",
              fontSize: "0.75rem",
              cursor: "pointer",
              border: "1px solid var(--line)",
              background: "transparent",
              color: "var(--muted)",
            }}
          >
            {loading ? "…" : "↻"}
          </button>
        </div>
      </div>

      {err ? (
        <div style={{ fontSize: "0.82rem", color: "var(--muted)", padding: "0.75rem 0" }}>{err}</div>
      ) : loading && rows.length === 0 ? (
        <div style={{ fontSize: "0.82rem", color: "var(--muted)", padding: "0.75rem 0" }}>
          Scanning Sepolia events…
        </div>
      ) : displayed.length === 0 ? (
        <div style={{ fontSize: "0.82rem", color: "var(--muted)", padding: "0.75rem 0" }}>
          No recent settled vaults yet. Clear a vault to claim #1.
        </div>
      ) : (
        <div style={{ display: "grid", gap: "0.45rem" }}>
          {displayed.map((r, i) => {
            const isWin = r.outcome === GameStatus.CashedOut;
            return (
              <a
                key={`${r.gameId}-${r.txHash}`}
                href={`${ETHERSCAN_BASE}/tx/${r.txHash}`}
                target="_blank"
                rel="noreferrer"
                style={{
                  display: "grid",
                  gridTemplateColumns: "auto 1fr auto auto",
                  alignItems: "center",
                  gap: "0.75rem",
                  padding: "0.55rem 0.75rem",
                  borderRadius: "10px",
                  background: "var(--panel-alt)",
                  border: "1px solid rgba(122, 49, 84, 0.45)",
                  textDecoration: "none",
                  color: "var(--text)",
                  fontSize: "0.82rem",
                }}
              >
                <span
                  style={{
                    fontFamily: "var(--mono)",
                    fontSize: "0.74rem",
                    color: tab === "top" && i === 0 ? "var(--pink-hi)" : "var(--muted)",
                    minWidth: "24px",
                  }}
                >
                  {tab === "top" ? `#${i + 1}` : `#${r.gameId}`}
                </span>
                <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", minWidth: 0 }}>
                  <span style={{ fontFamily: "var(--mono)", fontSize: "0.8rem" }}>
                    {shortAddr(r.player)}
                  </span>
                  <span
                    style={{
                      fontSize: "0.68rem",
                      color: "var(--muted)",
                      border: "1px solid var(--line)",
                      borderRadius: "6px",
                      padding: "1px 6px",
                    }}
                  >
                    {r.tier}
                  </span>
                </div>
                <span
                  style={{
                    fontFamily: "var(--mono)",
                    fontWeight: 700,
                    color: isWin ? "var(--safe)" : "var(--trap)",
                  }}
                >
                  {isWin ? formatMultiplier(r.multiplierBps) : "BUST"}
                </span>
                <span
                  style={{
                    fontFamily: "var(--mono)",
                    fontSize: "0.78rem",
                    color: isWin ? "var(--text)" : "var(--muted)",
                    textAlign: "right",
                    minWidth: "74px",
                  }}
                >
                  {isWin ? `+${formatEthShort(r.payout)} ETH` : "0.0000 ETH"}
                </span>
              </a>
            );
          })}
        </div>
      )}
    </section>
  );
}
