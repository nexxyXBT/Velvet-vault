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
          <img
            src={isTrap ? "/assets/vault-trap.jpg" : "/assets/vault-safe.jpg"}
            alt={isTrap ? "Trap" : "Safe"}
            className="tile-art"
            draggable={false}
          />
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
