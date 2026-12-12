import { type ReactNode, useEffect, useRef, useState } from "react";
import { useCreateWallet, usePrivy, useWallets } from "@privy-io/react-auth";
import { getFheInstance } from "../fhe";
import { getSepoliaProvider } from "../contract";

interface VaultGateProps {
  children: ReactNode;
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

  // Reset gate when user logs out
  useEffect(() => {
    if (!authenticated) {
      setEntered(false);
      setWalletOk(false);
      setFheOk(false);
      setRpcOk(false);
      setProgress(12);
    }
  }, [authenticated]);

  // Provision Privy embedded wallet if needed
  useEffect(() => {
    if (!ready || !authenticated || !walletsReady) return;
    if (hasEmbedded) {
      setWalletOk(true);
      return;
    }
    if (!creatingRef.current) {
      creatingRef.current = true;
      createWallet()
        .catch(() => {})
        .finally(() => {
          creatingRef.current = false;
          setWalletOk(true);
        });
    }
  }, [ready, authenticated, walletsReady, hasEmbedded, createWallet]);

  // Run real TFHE + Sepolia initialization on the loading screen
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

  // Smooth progress calculation
  useEffect(() => {
    if (!authenticated || entered) return;
    const target =
      15 + (walletOk ? 28 : 0) + (fheOk ? 32 : 0) + (rpcOk ? 20 : 0);
    setProgress((prev) => (target > prev ? target : prev));
  }, [authenticated, entered, walletOk, fheOk, rpcOk]);

  if (!ready) {
    return (
      <div className="gate-shell">
        <div className="gate-card">
          <div className="gate-brand">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M3 5L9.5 19L12 13.5L14.5 19L21 5" stroke="#FF6AA6" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
              <path d="M7.5 5L12 14.5L16.5 5" stroke="#E83B7F" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <h1>Velvet Vault</h1>
          </div>
          <p className="gate-sub">Connecting...</p>
        </div>
      </div>
    );
  }

  if (!authenticated) {
    return (
      <div className="gate-shell">
        <div className="gate-card">
          <div className="gate-brand">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M3 5L9.5 19L12 13.5L14.5 19L21 5" stroke="#FF6AA6" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
              <path d="M7.5 5L12 14.5L16.5 5" stroke="#E83B7F" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <h1>Velvet Vault</h1>
          </div>
          <p className="gate-kicker">Confidential 5×5 Vault · Powered by Zama FHEVM</p>

          <div className="gate-vault-frame">
            <img src="/assets/vault-locked.jpg" alt="Velvet Vault" className="gate-vault-img" />
          </div>

          <div className="gate-copy">
            <h2>ENTER THE VAULT</h2>
            <p className="gate-sub">
              Sign in with Privy to unlock your built-in Sepolia wallet and play with zero popups.
            </p>
          </div>

          <button type="button" className="btn-primary gate-cta" onClick={() => login()}>
            Continue with Privy
          </button>

          <div className="gate-methods">
            <button type="button" className="gate-method-btn" onClick={() => login()}>
              Email
            </button>
            <button type="button" className="gate-method-btn" onClick={() => login()}>
              Google
            </button>
            <button type="button" className="gate-method-btn" onClick={() => login()}>
              Passkey
            </button>
          </div>

          <div className="gate-footer">
            Secured by Privy · Embedded Sepolia Wallet
          </div>
        </div>
      </div>
    );
  }

  if (!entered) {
    return (
      <div className="gate-shell">
        <div className="gate-card loader-card">
          <h2 className="loader-title">INITIALIZING VAULT...</h2>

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

          <ul className="loader-steps">
            <li className={walletOk ? "done" : "active"}>
              <span className="step-dot" />
              Unlocking Privy embedded wallet...
            </li>
            <li className={fheOk ? "done" : "active"}>
              <span className="step-dot" />
              Pre-warming TFHE WASM decryption...
            </li>
            <li className={rpcOk ? "done" : "active"}>
              <span className="step-dot" />
              Connecting to Zama FHEVM Sepolia...
            </li>
          </ul>
        </div>
      </div>
    );
  }

  return <>{children}</>;
}
