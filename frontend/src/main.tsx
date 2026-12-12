import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { PrivyProvider } from "@privy-io/react-auth";
import { sepolia } from "viem/chains";
import "./index.css";
import App from "./App.tsx";
import { VaultGate } from "./components/VaultGate.tsx";

const appId = import.meta.env.VITE_PRIVY_APP_ID;

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {appId ? (
      <PrivyProvider
        appId={appId}
        config={{
          defaultChain: sepolia,
          supportedChains: [sepolia],
          loginMethods: ["email", "google", "passkey"],
          appearance: {
            theme: "dark",
            accentColor: "#E83B7F",
          },
          embeddedWallets: {
            ethereum: {
              createOnLogin: "all-users",
            },
          },
        }}
      >
        <VaultGate>
          <App />
        </VaultGate>
      </PrivyProvider>
    ) : (
      <div style={{ padding: 24, color: "#fff", fontFamily: "sans-serif" }}>
        Missing <code>VITE_PRIVY_APP_ID</code> environment variable.
      </div>
    )}
  </StrictMode>
);
