export type TileVisualStatus =
  | "locked"
  | "selected"
  | "pending"
  | "safe"
  | "trap"
  | "fairness-safe"
  | "fairness-trap";

interface VaultTileProps {
  index: number;
  status: TileVisualStatus;
  stepLabel?: string;
  onClick: () => void;
  disabled: boolean;
}

function TrapSvg({ idSuffix }: { idSuffix: number }) {
  const bgId = `trap-bg-${idSuffix}`;
  const glowId = `trap-glow-${idSuffix}`;
  return (
    <svg
      viewBox="0 0 120 120"
      className="tile-art tile-trap-svg"
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
    >
      <defs>
        <radialGradient id={bgId} cx="50%" cy="50%" r="65%">
          <stop offset="0%" stopColor="#3b0818" />
          <stop offset="65%" stopColor="#19040b" />
          <stop offset="100%" stopColor="#0c0206" />
        </radialGradient>
        <filter id={glowId} x="-30%" y="-30%" width="160%" height="160%">
          <feGaussianBlur stdDeviation="2.8" result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>

      <rect width="120" height="120" fill={`url(#${bgId})`} />
      <rect
        x="7"
        y="7"
        width="106"
        height="106"
        rx="10"
        fill="none"
        stroke="#521628"
        strokeWidth="2.5"
      />
      <rect
        x="13"
        y="13"
        width="94"
        height="94"
        rx="6"
        fill="none"
        stroke="#ff2a55"
        strokeOpacity="0.28"
        strokeWidth="1"
      />

      <circle cx="15" cy="15" r="2.2" fill="#7a243d" />
      <circle cx="105" cy="15" r="2.2" fill="#7a243d" />
      <circle cx="15" cy="105" r="2.2" fill="#7a243d" />
      <circle cx="105" cy="105" r="2.2" fill="#7a243d" />

      <g filter={`url(#${glowId})`}>
        <line x1="20" y1="20" x2="100" y2="100" stroke="#ff2a55" strokeWidth="5.5" strokeLinecap="round" />
        <line x1="100" y1="20" x2="20" y2="100" stroke="#ff2a55" strokeWidth="5.5" strokeLinecap="round" />
        <line x1="20" y1="20" x2="100" y2="100" stroke="#ff9cb3" strokeWidth="1.8" strokeLinecap="round" />
        <line x1="100" y1="20" x2="20" y2="100" stroke="#ff9cb3" strokeWidth="1.8" strokeLinecap="round" />

        <polygon
          points="60,37 83,60 60,83 37,60"
          fill="#1b040c"
          stroke="#ff335c"
          strokeWidth="3"
          strokeLinejoin="round"
        />
      </g>

      <rect x="57.5" y="48" width="5" height="14" rx="2.5" fill="#ff6b8b" />
      <circle cx="60" cy="69" r="3" fill="#ff6b8b" />
    </svg>
  );
}

export function VaultTile({
  index,
  status,
  stepLabel,
  onClick,
  disabled,
}: VaultTileProps) {
  const isFlipped =
    status === "safe" ||
    status === "trap" ||
    status === "fairness-safe" ||
    status === "fairness-trap";

  const isTrap = status === "trap" || status === "fairness-trap";
  const isSafeWin = status === "safe";
  const isFairnessOnly = status === "fairness-safe" || status === "fairness-trap";

  return (
    <button
      type="button"
      className={`tile-scene ${status}`}
      onClick={onClick}
      disabled={disabled}
      aria-label={`Vault tile ${index + 1}`}
    >
      {isSafeWin && (
        <span className="safe-burst" aria-hidden="true">
          <span className="safe-ring" />
          <span className="safe-ring delay" />
          {stepLabel && <span className="safe-float">+{stepLabel}</span>}
        </span>
      )}

      <div className={`tile-card ${isFlipped ? "is-flipped" : ""}`}>
        <div className={`tile-face tile-front ${status === "selected" ? "is-selected" : ""}`}>
          <img
            src="/assets/vault-locked.jpg"
            alt=""
            className="tile-art"
            draggable={false}
          />
          {status === "pending" && (
            <div className="tile-pending-overlay">
              <svg className="tumbler-ring" viewBox="0 0 36 36" width="26" height="26" fill="none">
                <circle cx="18" cy="18" r="14" stroke="#4D2138" strokeWidth="3" />
                <path d="M18 4 A14 14 0 0 1 32 18" stroke="#FF4DA6" strokeWidth="3" strokeLinecap="round" />
              </svg>
            </div>
          )}
          {status === "selected" && (
            <span className="tile-selected-badge">PICK</span>
          )}
          <span className="tile-idx">#{index + 1}</span>
        </div>

        <div className={`tile-face tile-back ${isFairnessOnly ? "fairness-dim" : ""} ${isSafeWin ? "is-safe-glow" : ""}`}>
          {isTrap ? (
            <TrapSvg idSuffix={index} />
          ) : (
            <img
              src="/assets/vault-safe.jpg"
              alt="Safe"
              className="tile-art"
              draggable={false}
            />
          )}
          <div className="tile-tag-row">
            <span className={`tile-state ${isTrap ? "trap" : "safe"}`}>
              {isTrap ? "TRAP" : "SAFE"}
            </span>
          </div>
          <span className="tile-idx">#{index + 1}</span>
        </div>
      </div>
    </button>
  );
}
