import { useEffect, useRef } from "react";

interface WinCardModalProps {
  mult: string;
  payout: string;
  tier: string;
  safeMask: number;
  trapMask: number | null;
  gameId?: string;
  onClose: () => void;
}

export default function WinCardModal({
  mult,
  payout,
  tier,
  safeMask,
  trapMask,
  gameId,
  onClose,
}: WinCardModalProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const W = 1200;
    const H = 630;
    canvas.width = W;
    canvas.height = H;

    // Background
    ctx.fillStyle = "#1a0610";
    ctx.fillRect(0, 0, W, H);

    const glow = ctx.createRadialGradient(340, 140, 40, 340, 260, 620);
    glow.addColorStop(0, "rgba(232, 59, 127, 0.34)");
    glow.addColorStop(1, "rgba(26, 6, 16, 0)");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);

    // Outer frame
    ctx.strokeStyle = "#7a3154";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(28, 28, W - 56, H - 56, 28);
    ctx.stroke();

    // Left column text
    ctx.fillStyle = "#ff6aa6";
    ctx.font = "700 22px system-ui, -apple-system, sans-serif";
    ctx.fillText("VELVET VAULT · ZAMA FHEVM", 78, 108);

    ctx.fillStyle = "#c99bb1";
    ctx.font = "600 24px system-ui, -apple-system, sans-serif";
    ctx.fillText(`VAULT CLEARED · ${tier.toUpperCase()}${gameId ? ` · #${gameId}` : ""}`, 78, 164);

    ctx.fillStyle = "#fff2f7";
    ctx.font = "800 128px system-ui, -apple-system, sans-serif";
    ctx.fillText(mult, 74, 315);

    ctx.fillStyle = "#22c55e";
    ctx.font = "700 46px ui-monospace, monospace";
    ctx.fillText(`+${payout} ETH`, 78, 392);

    ctx.fillStyle = "#c99bb1";
    ctx.font = "500 22px system-ui, -apple-system, sans-serif";
    ctx.fillText("Encrypted onchain mines · KMS-verified fairness", 78, 496);

    ctx.fillStyle = "#fff2f7";
    ctx.font = "700 26px ui-monospace, monospace";
    ctx.fillText("velvet-vault.fun", 78, 546);

    // Right column 5x5 board
    const gridSize = 390;
    const cellGap = 12;
    const cellSize = (gridSize - cellGap * 4) / 5;
    const startX = W - gridSize - 84;
    const startY = (H - gridSize) / 2;

    for (let i = 0; i < 25; i++) {
      const col = i % 5;
      const row = Math.floor(i / 5);
      const x = startX + col * (cellSize + cellGap);
      const y = startY + row * (cellSize + cellGap);

      const isSafe = (safeMask & (1 << i)) !== 0;
      const isTrap = trapMask !== null && (trapMask & (1 << i)) !== 0;

      ctx.beginPath();
      ctx.roundRect(x, y, cellSize, cellSize, 14);
      if (isSafe) {
        ctx.fillStyle = "#16a34a";
        ctx.fill();
        ctx.strokeStyle = "#4ade80";
        ctx.lineWidth = 2.5;
        ctx.stroke();
        ctx.fillStyle = "#ffffff";
        ctx.font = "700 30px system-ui, sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText("◆", x + cellSize / 2, y + cellSize / 2 + 1);
      } else if (isTrap) {
        ctx.fillStyle = "rgba(255, 71, 105, 0.25)";
        ctx.fill();
        ctx.strokeStyle = "#ff4769";
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.fillStyle = "#ff6b86";
        ctx.font = "700 26px system-ui, sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText("✕", x + cellSize / 2, y + cellSize / 2 + 1);
      } else {
        ctx.fillStyle = "#311122";
        ctx.fill();
        ctx.strokeStyle = "#522038";
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
    }
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
  }, [mult, payout, tier, safeMask, trapMask, gameId]);

  const handleDownload = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const link = document.createElement("a");
    link.download = `velvet-vault-${mult.replace(".", "_")}.png`;
    link.href = canvas.toDataURL("image/png");
    link.click();
  };

  const handleShareX = () => {
    const text = `Just cleared a ${tier} vault at ${mult} (+${payout} ETH) on Velvet Vault — confidential 5x5 onchain mines powered by @zama FHEVM.\n\nPlay live: https://www.velvet-vault.fun/`;
    window.open(`https://x.com/intent/tweet?text=${encodeURIComponent(text)}`, "_blank", "noopener,noreferrer");
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card"
        style={{ maxWidth: "560px", width: "94vw" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-head">
          <h2>Share Win Card</h2>
          <button type="button" className="btn-pill" onClick={onClose}>
            Close
          </button>
        </div>

        <canvas
          ref={canvasRef}
          style={{
            width: "100%",
            height: "auto",
            borderRadius: "12px",
            border: "1px solid var(--line)",
            marginBottom: "0.9rem",
            display: "block",
          }}
        />

        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.65rem" }}>
          <button type="button" className="btn-primary" onClick={handleDownload}>
            Download PNG
          </button>
          <button
            type="button"
            className="btn-pill"
            style={{
              width: "100%",
              padding: "0.75rem",
              fontWeight: 700,
              borderColor: "var(--pink)",
              color: "var(--text)",
            }}
            onClick={handleShareX}
          >
            Share on X
          </button>
        </div>
      </div>
    </div>
  );
}
