import { CONTRACT_ADDRESS, ETHERSCAN_BASE } from "../contract";

export interface RecentRun {
  id: string;
  tier: string;
  wagerEth: string;
  payoutEth: string;
  multiplier: string;
  safeCount: number;
  outcome: "win" | "bust";
  ts: number;
}

export function RecentRuns({ runs }: { runs: RecentRun[] }) {
  return (
    <section className="card recent-card">
      <div className="recent-head">
        <span className="section-label" style={{ marginBottom: 0 }}>Recent Vaults</span>
        <a
          href={`${ETHERSCAN_BASE}/address/${CONTRACT_ADDRESS}`}
          target="_blank"
          rel="noreferrer"
          className="recent-link"
        >
          Contract ↗
        </a>
      </div>

      {runs.length === 0 ? (
        <div className="recent-empty">
          Your completed rounds will appear here.
        </div>
      ) : (
        <div className="recent-list">
          {runs.map((r) => (
            <div key={r.id} className={`recent-row ${r.outcome}`}>
              <div className="recent-left">
                <span className="recent-id">#{r.id}</span>
                <span className="recent-tier">{r.tier}</span>
                <span className="recent-hits">{r.safeCount} hit{r.safeCount === 1 ? "" : "s"}</span>
              </div>
              <div className="recent-right">
                <span className={`recent-mult ${r.outcome}`}>
                  {r.outcome === "win" ? r.multiplier : "BUST"}
                </span>
                <span className="recent-amt">
                  {r.outcome === "win" ? `+${r.payoutEth}` : `-${r.wagerEth}`} ETH
                </span>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
