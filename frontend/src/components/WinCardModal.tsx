import { useCallback, useEffect, useRef, useState } from "react";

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
  const [aiImage, setAiImage] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [fallbackNote, setFallbackNote] = useState<string | null>(null);

  const drawFallbackCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const W = 1280;
    const H = 720;
    canvas.width = W;
    canvas.height = H;

    ctx.fillStyle = "#1a0610";
    ctx.fillRect(0, 0, W, H);

    const glow = ctx.createRadialGradient(340, 160, 40, 340, 280, 650);
    glow.addColorStop(0, "rgba(232, 59, 127, 0.34)");
    glow.addColorStop(1, "rgba(26, 6, 16, 0)");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);

    ctx.strokeStyle = "#7a3154";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(28, 28, W - 56, H - 56, 28);
    ctx.stroke();

    ctx.fillStyle = "#ff6aa6";
    ctx.font = "700 24px system-ui, -apple-system, sans-serif";
    ctx.fillText("VELVET VAULT · ZAMA FHEVM", 84, 120);

    ctx.fillStyle = "#c99bb1";
    ctx.font = "600 26px system-ui, -apple-system, sans-serif";
    ctx.fillText(`VAULT CLEARED · ${tier.toUpperCase()}${gameId ? ` · #${gameId}` : ""}`, 84, 182);

    ctx.fillStyle = "#22c55e";
    ctx.font = "800 144px system-ui, -apple-system, sans-serif";
    ctx.fillText(mult, 80, 355);

    ctx.fillStyle = "#4ade80";
    ctx.font = "700 50px ui-monospace, monospace";
    ctx.fillText(`+${payout} ETH`, 84, 440);

    ctx.fillStyle = "#fff2f7";
    ctx.font = "700 28px ui-monospace, monospace";
    ctx.fillText("velvet-vault.fun", 84, 610);

    const gridSize = 420;
    const cellGap = 12;
    const cellSize = (gridSize - cellGap * 4) / 5;
    const startX = W - gridSize - 90;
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
      } else if (isTrap) {
        ctx.fillStyle = "rgba(255, 71, 105, 0.25)";
        ctx.fill();
        ctx.strokeStyle = "#ff4769";
        ctx.lineWidth = 2;
        ctx.stroke();
      } else {
        ctx.fillStyle = "#311122";
        ctx.fill();
        ctx.strokeStyle = "#522038";
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
    }
  }, [mult, payout, tier, safeMask, trapMask, gameId]);

  const generateAiCard = useCallback(async () => {
    setLoading(true);
    setFallbackNote(null);
    try {
      const res = await fetch("/api/win-card", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mult, payout, tier, gameId }),
      });
      const data = await res.json();
      if (!res.ok || !data?.image) {
        throw new Error(data?.error || "AI card unavailable");
      }
      setAiImage(data.image);
    } catch (err: any) {
      setAiImage(null);
      setFallbackNote(err?.message || "Showing instant fallback card.");
    } finally {
      setLoading(false);
    }
  }, [mult, payout, tier, gameId]);

  useEffect(() => {
    generateAiCard();
  }, [generateAiCard]);

  useEffect(() => {
    if (!loading && !aiImage) {
      drawFallbackCanvas();
    }
  }, [loading, aiImage, drawFallbackCanvas]);

  const handleDownload = () => {
    const link = document.createElement("a");
    link.download = `velvet-vault-${mult.replace(".", "_")}.png`;
    if (aiImage) {
      link.href = aiImage;
      link.click();
      return;
    }
    const canvas = canvasRef.current;
    if (!canvas) return;
    link.href = canvas.toDataURL("image/png");
    link.click();
  };

  const handleShareX = () => {
    const text = `Just cleared a ${tier} vault at ${mult} (+${payout} ETH) on Velvet Vault — confidential 5x5 onchain mines powered by @zama FHEVM.\n\nPlay live: https://www.velvet-vault.fun/`;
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

        <div
          style={{
            position: "relative",
            width: "100%",
            aspectRatio: "16 / 9",
            borderRadius: "12px",
            border: "1px solid var(--line)",
            overflow: "hidden",
            marginBottom: "0.75rem",
            background: "var(--panel-alt)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          {loading ? (
            <div style={{ textAlign: "center", padding: "1.25rem" }}>
              <div style={{ fontWeight: 700, fontSize: "0.95rem", color: "var(--text)" }}>
                Generating PnL Card…
              </div>
              <div style={{ fontSize: "0.78rem", color: "var(--muted)", marginTop: "0.35rem" }}>
                Rendering {mult} · +{payout} ETH with Gemini
              </div>
            </div>
          ) : aiImage ? (
            <img
              src={aiImage}
              alt={`Velvet Vault ${mult} Win Card`}
              style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
            />
          ) : (
            <canvas
              ref={canvasRef}
              style={{ width: "100%", height: "100%", display: "block" }}
            />
          )}
        </div>

        {fallbackNote && (
          <div style={{ fontSize: "0.74rem", color: "var(--muted)", marginBottom: "0.65rem" }}>
            {fallbackNote}
          </div>
        )}

        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr auto", gap: "0.55rem" }}>
          <button
            type="button"
            className="btn-primary"
            disabled={loading}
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
          <button
            type="button"
            className="btn-pill"
            disabled={loading}
            title="Regenerate card"
            onClick={generateAiCard}
            style={{ padding: "0.75rem 0.9rem" }}
          >
            ↻
          </button>
        </div>
      </div>
    </div>
  );
}
