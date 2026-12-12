export type TileVisualStatus =
  | "locked"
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
  const isFairnessOnly = status === "fairness-safe" || status === "fairness-trap";
  const num = String(index + 1).padStart(2, "0");

  return (
    <button
      type="button"
      className={`tile-scene ${status}`}
      onClick={onClick}
      disabled={disabled}
      aria-label={`Vault tile ${index + 1}`}
    >
      <div className={`tile-card ${isFlipped ? "is-flipped" : ""}`}>
        <div className="tile-face tile-front">
          <img
            src="/assets/vault-locked.jpg"
            alt=""
            className="tile-art"
            draggable={false}
          />
          {status === "pending" && (
            <div className="tile-pending-overlay">
              <svg className="tumbler-ring" viewBox="0 0 36 36" width="28" height="28" fill="none">
                <circle cx="18" cy="18" r="14" stroke="#4D2138" strokeWidth="3" />
                <path d="M18 4 A14 14 0 0 1 32 18" stroke="#FF4DA6" strokeWidth="3" strokeLinecap="round" />
              </svg>
            </div>
          )}
          <span className="tile-idx">{num}</span>
        </div>

        <div className={`tile-face tile-back ${isFairnessOnly ? "fairness-dim" : ""}`}>
          <img
            src={isTrap ? "/assets/vault-trap.jpg" : "/assets/vault-safe.jpg"}
            alt={isTrap ? "Trap" : "Safe"}
            className="tile-art"
            draggable={false}
          />
          <div className="tile-tag-row">
            {!isTrap && stepLabel && !isFairnessOnly && (
              <span className="tile-mult">+{stepLabel}</span>
            )}
            <span className={`tile-state ${isTrap ? "trap" : "safe"}`}>
              {isTrap ? "TRAP" : "SAFE"}
            </span>
          </div>
          <span className="tile-idx">{num}</span>
        </div>
      </div>
    </button>
  );
}
