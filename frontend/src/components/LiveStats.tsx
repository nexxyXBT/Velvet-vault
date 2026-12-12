interface RunLike {
  wagerEth: string;
  payoutEth: string;
  outcome: string;
}

interface LiveStatsProps {
  runs: RunLike[];
  onClose: () => void;
}

export function LiveStats({ runs, onClose }: LiveStatsProps) {
  const ordered = [...runs].reverse();
  let wagered = 0;
  let profit = 0;
  let wins = 0;
  let losses = 0;
  const points: number[] = [0];

  for (const r of ordered) {
    const w = parseFloat(r.wagerEth) || 0;
    const p = parseFloat(r.payoutEth) || 0;
    wagered += w;
    if (r.outcome === "win") {
      wins += 1;
      profit += p - w;
    } else {
      losses += 1;
      profit -= w;
    }
    points.push(profit);
  }

  const minVal = Math.min(...points, 0);
  const maxVal = Math.max(...points, 0);
  const span = maxVal - minVal || 1;
  const W = 240;
  const H = 64;

  const coords = points.map((val, idx) => {
    const x = points.length === 1 ? W : (idx / (points.length - 1)) * W;
    const y = H - 6 - ((val - minVal) / span) * (H - 12);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });

  const strokeColor = profit >= 0 ? "#2EE59D" : "#FF3B6B";
  const areaPath = `M 0,${H} L ${coords.join(" L ")} L ${W},${H} Z`;
  const linePath = `M ${coords.join(" L ")}`;

  return (
    <div className="stats-popover" role="dialog" aria-label="Live Session Stats">
      <div className="stats-head">
        <span className="stats-title">Live Stats</span>
        <button type="button" className="stats-close" onClick={onClose} aria-label="Close stats">
          ✕
        </button>
      </div>

      <div className="stats-metrics">
        <div className="stats-box">
          <span className="stats-lbl">Profit</span>
          <strong className={profit >= 0 ? "is-pos" : "is-neg"}>
            {profit >= 0 ? "+" : ""}
            {profit.toFixed(4)} ETH
          </strong>
        </div>
        <div className="stats-box">
          <span className="stats-lbl">Wagered</span>
          <strong>{wagered.toFixed(4)} ETH</strong>
        </div>
      </div>

      <div className="stats-chart-wrap">
        <svg viewBox={`0 0 ${W} ${H}`} className="stats-svg" preserveAspectRatio="none">
          <defs>
            <linearGradient id="vvPnlFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={strokeColor} stopOpacity="0.32" />
              <stop offset="100%" stopColor={strokeColor} stopOpacity="0.0" />
            </linearGradient>
          </defs>
          <path d={areaPath} fill="url(#vvPnlFill)" />
          <path d={linePath} fill="none" stroke={strokeColor} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </div>

      <div className="stats-wl">
        <span>Wins <strong className="is-pos">{wins}</strong></span>
        <span>Losses <strong className="is-neg">{losses}</strong></span>
      </div>
    </div>
  );
}
