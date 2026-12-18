import { useEffect, useRef, useState } from "react";

interface WinCardModalProps {
  mult: string;
  payout: string;
  ethUsdPrice?: number | null;
  tier: string;
  safeMask: number;
  trapMask: number | null;
  gameId?: string;
  onClose: () => void;
}

export default function WinCardModal({
  mult,
  payout,
  ethUsdPrice,
  tier,
  gameId,
  onClose,
}: WinCardModalProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [ready, setReady] = useState(false);
  const cleanEth = payout.replace(/^\+/, "");
  const ethNum = Number(cleanEth.replace(/[^\d.]/g, ""));
  const displayPayout =
    ethUsdPrice && Number.isFinite(ethNum) && ethNum > 0
      ? `+${(ethNum * ethUsdPrice).toLocaleString("en-US", {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        })}`
      : `+${cleanEth} ETH`;


  useEffect(() => {
    let cancelled = false;

    const renderCard = async () => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      if (document.fonts?.ready) {
        try {
          await document.fonts.ready;
        } catch {}
      }

      const W = 1280;
      const H = 720;
      canvas.width = W;
      canvas.height = H;

      const drawTextOverlay = () => {
        const cx = 325;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";

        // Brand header
        ctx.save();
        ctx.shadowColor = "rgba(232, 59, 127, 0.7)";
        ctx.shadowBlur = 18;
        ctx.fillStyle = "#fff2f7";
        ctx.font = '800 40px "Plus Jakarta Sans", system-ui, sans-serif';
        ctx.fillText("VELVET VAULT", cx, 148);
        ctx.restore();

        // Pill badge
        const badgeText = `VAULT CLEARED · ${tier.toUpperCase()}${gameId ? ` · #${gameId}` : ""}`;
        ctx.font = '700 21px "Plus Jakarta Sans", system-ui, sans-serif';
        const pillW = Math.min(480, Math.max(300, ctx.measureText(badgeText).width + 52));
        const pillH = 48;
        const pillX = cx - pillW / 2;
        const pillY = 212;

        ctx.save();
        ctx.fillStyle = "rgba(34, 11, 23, 0.78)";
        ctx.strokeStyle = "rgba(232, 59, 127, 0.55)";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.roundRect(pillX, pillY, pillW, pillH, 12);
        ctx.fill();
        ctx.stroke();

        ctx.shadowColor = "rgba(255, 106, 166, 0.45)";
        ctx.shadowBlur = 10;
        ctx.fillStyle = "#f9a8d4";
        ctx.fillText(badgeText, cx, pillY + pillH / 2 + 1);
        ctx.restore();

        // Giant emerald multiplier
        ctx.save();
        const multSize = mult.length > 6 ? 104 : 132;
        ctx.font = `800 ${multSize}px "Plus Jakarta Sans", system-ui, sans-serif`;
        ctx.shadowColor = "rgba(34, 197, 94, 0.65)";
        ctx.shadowBlur = 32;
        const grad = ctx.createLinearGradient(cx, 325, cx, 455);
        grad.addColorStop(0, "#86efac");
        grad.addColorStop(0.5, "#4ade80");
        grad.addColorStop(1, "#22c55e");
        ctx.fillStyle = grad;
        ctx.fillText(mult, cx, 392);
        ctx.restore();

        // Payout line
        ctx.save();
        ctx.font = '700 46px "IBM Plex Mono", ui-monospace, monospace';
        ctx.shadowColor = "rgba(34, 197, 94, 0.45)";
        ctx.shadowBlur = 16;
        ctx.fillStyle = "#4ade80";
        ctx.fillText(displayPayout, cx, 492);
        ctx.restore();

        // Footer URL
        ctx.save();
        ctx.font = '600 24px "IBM Plex Mono", ui-monospace, monospace';
        ctx.fillStyle = "#c99bb1";
        ctx.fillText("velvet-vault.fun", cx, 608);
        ctx.restore();

        if (!cancelled) setReady(true);
      };

      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => {
        if (cancelled) return;
        ctx.drawImage(img, 0, 0, W, H);
        drawTextOverlay();
      };
      img.onerror = () => {
        if (cancelled) return;
        ctx.fillStyle = "#1a0610";
        ctx.fillRect(0, 0, W, H);
        drawTextOverlay();
      };
      img.src = "/pnl-template.jpg";
    };

    renderCard();
    return () => {
      cancelled = true;
    };
  }, [mult, displayPayout, tier, gameId]);

  const handleDownload = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const link = document.createElement("a");
    link.download = `velvet-vault-${mult.replace(".", "_")}.png`;
    link.href = canvas.toDataURL("image/png");
    link.click();
  };

  const handleShareX = () => {
    const text = `Just cleared a ${tier} vault at ${mult} (${displayPayout}) on Velvet Vault — confidential 5x5 onchain mines powered by @zama FHEVM.\n\nPlay live: https://www.velvet-vault.fun/`;
    window.open(
      `https://x.com/intent/tweet?text=${encodeURIComponent(text)}`,
      "_blank",
      "noopener,noreferrer"
    );
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card"
        style={{ maxWidth: "580px", width: "94vw" }}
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
            aspectRatio: "16 / 9",
            borderRadius: "12px",
            border: "1px solid var(--line)",
            marginBottom: "0.9rem",
            display: "block",
            background: "var(--panel-alt)",
          }}
        />

        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.65rem" }}>
          <button
            type="button"
            className="btn-primary"
            disabled={!ready}
            onClick={handleDownload}
          >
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
