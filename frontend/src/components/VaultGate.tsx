import { type ReactNode, useEffect, useRef, useState } from "react";
import { useCreateWallet, usePrivy, useWallets } from "@privy-io/react-auth";
import { getFheInstance } from "../fhe";
import { getSepoliaProvider } from "../contract";

interface VaultGateProps {
  children: ReactNode;
}

function BrandLockup() {
  return (
    <div className="vv-brand">
      <svg
        className="vv-logo-mark"
        width="30"
        height="30"
        viewBox="0 0 40 40"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id="vvGatePinkHex" x1="6" y1="4" x2="34" y2="36" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#FF5CA8" />
            <stop offset="55%" stopColor="#EC2F84" />
            <stop offset="100%" stopColor="#B8145E" />
          </linearGradient>
        </defs>
        <path d="M20 2.5L35 11.2V28.8L20 37.5L5 28.8V11.2L20 2.5Z" fill="url(#vvGatePinkHex)" />
        <path d="M20 2.5L35 11.2L20 20L5 11.2L20 2.5Z" fill="#FF9ED0" fillOpacity="0.24" />
        <path d="M35 11.2V28.8L20 37.5V20L35 11.2Z" fill="#5C062D" fillOpacity="0.22" />
        <path d="M10.5 13.5H15.3L20 22.4L24.7 13.5H29.5L20 30.2L10.5 13.5Z" fill="#0D070C" />
        <path d="M20 10.2L23.2 13.5L20 16.8L16.8 13.5L20 10.2Z" fill="#0D070C" />
      </svg>
      <span className="vv-wordmark">VELVET VAULT</span>
    </div>
  );
}

function TopMascot() {
  return (
    <img
      src="/assets/mascot.webp"
      alt=""
      draggable={false}
      style={{
        position: "absolute",
        top: "-54px",
        left: "50%",
        transform: "translateX(-50%)",
        width: "76px",
        height: "76px",
        objectFit: "contain",
        filter: "drop-shadow(0 0 14px rgba(236, 47, 132, 0.55))",
        pointerEvents: "none",
        zIndex: 5,
      }}
    />
  );
}

export function VaultGate({ children }: VaultGateProps) {
  const { ready, authenticated, login } = usePrivy();
  const { wallets, ready: walletsReady } = useWallets();
  const { createWallet } = useCreateWallet();

  const [entered, setEntered] = useState(false);
  const [walletOk, setWalletOk] = useState(false);
  const [fheOk, setFheOk] = useState(false);
  const [rpcOk, setRpcOk] = useState(false);
  const [progress, setProgress] = useState(12);

  const creatingRef = useRef(false);
  const embeddedWallet = wallets.find((w) => w.walletClientType === "privy");
  const hasEmbedded = Boolean(embeddedWallet?.address);

  useEffect(() => {
    if (!authenticated) {
      creatingRef.current = false;
      setEntered(false);
      setWalletOk(false);
      setFheOk(false);
      setRpcOk(false);
      setProgress(12);
    }
  }, [authenticated]);

  useEffect(() => {
    if (!ready || !authenticated || !walletsReady) return;
    if (hasEmbedded) {
      setWalletOk(true);
      return;
    }
    if (!creatingRef.current) {
      creatingRef.current = true;
      let cancelled = false;
      createWallet()
        .catch(() => {})
        .finally(() => {
          if (!cancelled) setWalletOk(true);
        });
      return () => {
        cancelled = true;
      };
    }
  }, [ready, authenticated, walletsReady, hasEmbedded, createWallet]);

  useEffect(() => {
    if (!authenticated || entered) return;
    let cancelled = false;
    const startedAt = Date.now();

    const p1 = getFheInstance()
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setFheOk(true);
      });

    const p2 = getSepoliaProvider()
      .getBlockNumber()
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setRpcOk(true);
      });

    const safety = window.setTimeout(() => {
      if (!cancelled) {
        setProgress(100);
        setEntered(true);
      }
    }, 6500);

    Promise.all([p1, p2]).then(() => {
      if (cancelled) return;
      const elapsed = Date.now() - startedAt;
      const waitMs = Math.max(0, 1700 - elapsed);
      window.setTimeout(() => {
        if (!cancelled) {
          setProgress(100);
          window.setTimeout(() => {
            if (!cancelled) setEntered(true);
          }, 260);
        }
      }, waitMs);
    });

    return () => {
      cancelled = true;
      window.clearTimeout(safety);
    };
  }, [authenticated, entered]);

  useEffect(() => {
    if (!authenticated || entered) return;
    const target = 15 + (walletOk ? 28 : 0) + (fheOk ? 32 : 0) + (rpcOk ? 20 : 0);
    setProgress((prev) => (target > prev ? target : prev));
  }, [authenticated, entered, walletOk, fheOk, rpcOk]);

  if (!ready) {
    return (
      <div className="gate-shell">
        <div className="gate-card loader-card" style={{ position: "relative", overflow: "visible", marginTop: "32px" }}>
          <TopMascot />
          <div className="gate-brand">
            <BrandLockup />
          </div>
          <div className="loader-dial-wrap">
            <div className="loader-ring" />
            <img src="/assets/vault-locked.jpg" alt="" className="loader-core-img" />
          </div>
        </div>
      </div>
    );
  }

  if (!authenticated) {
    return (
      <div className="gate-shell">
        <div className="gate-card" style={{ position: "relative", overflow: "visible", marginTop: "32px" }}>
          <TopMascot />
          <div className="gate-brand">
            <BrandLockup />
          </div>
          <p className="gate-kicker">Confidential 5×5 Vault</p>

          <div className="gate-vault-frame">
            <img src="/assets/vault-locked.jpg" alt="Velvet Vault" className="gate-vault-img" />
          </div>

          <div className="gate-copy">
            <h2>ENTER THE VAULT</h2>
            <p className="gate-sub">Sign in to unlock your vault and play with zero popups.</p>
          </div>

          <button type="button" className="btn-primary gate-cta" onClick={() => login()}>
            Continue
          </button>
        </div>
      </div>
    );
  }

  if (!entered) {
    return (
      <div className="gate-shell">
        <div className="gate-card loader-card" style={{ position: "relative", overflow: "visible", marginTop: "32px" }}>
          <TopMascot />
          <h2 className="loader-title">ENTERING VAULT...</h2>

          <div className="loader-dial-wrap">
            <div className="loader-ring" />
            <img src="/assets/vault-locked.jpg" alt="" className="loader-core-img" />
          </div>

          <div className="loader-bar-row">
            <div className="loader-track">
              <div className="loader-fill" style={{ width: `${progress}%` }} />
            </div>
            <span className="loader-pct">{progress}%</span>
          </div>
        </div>
      </div>
    );
  }

  return <>{children}</>;
}
