import { Loader2 } from "lucide-react";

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

  return (
    <button
      type="button"
      className={`tile-3d-scene ${status}`}
      onClick={onClick}
      disabled={disabled}
      aria-label={`Vault tile ${index + 1}`}
    >
      <div className={`tile-3d-card ${isFlipped ? "is-flipped" : ""}`}>
        <div className="tile-face tile-front">
          <img
            src="/assets/vault-locked.jpg"
            alt="Locked vault"
            className="tile-art"
            draggable={false}
          />
          {status === "pending" && (
            <div className="tile-pending-overlay">
              <Loader2 size={24} className="spin" />
            </div>
          )}
          <span className="tile-idx">#{index + 1}</span>
        </div>

        <div className={`tile-face tile-back ${isFairnessOnly ? "fairness-dim" : ""}`}>
          <img
            src={isTrap ? "/assets/vault-trap.jpg" : "/assets/vault-safe.jpg"}
            alt={isTrap ? "Trap" : "Safe emerald"}
            className="tile-art"
            draggable={false}
          />
          <div className="tile-badge-stack">
            {!isTrap && stepLabel && !isFairnessOnly && (
              <span className="tile-mult-pill">+{stepLabel}</span>
            )}
            <span className={`tile-status-pill ${isTrap ? "trap" : "safe"}`}>
              {isTrap ? "TRAP" : "SAFE"}
            </span>
          </div>
          <span className="tile-idx">#{index + 1}</span>
        </div>
      </div>
    </button>
  );
}
