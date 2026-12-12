import { initSDK, createInstance, SepoliaConfig } from "@zama-fhe/relayer-sdk/web";

const SEPOLIA_RPC = import.meta.env.VITE_SEPOLIA_RPC || "https://ethereum-sepolia-rpc.publicnode.com";
let fheInstancePromise: Promise<any> | null = null;

export function getFheInstance(): Promise<any> {
  if (!fheInstancePromise) {
    fheInstancePromise = (async () => {
      await initSDK();
      return createInstance({
        ...SepoliaConfig,
        network: SEPOLIA_RPC,
      });
    })();
  }
  return fheInstancePromise;
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function publicDecryptHandle(handle: string): Promise<{
  clearValue: unknown;
  decryptionProof: string;
}> {
  const instance = await getFheInstance();
  let lastErr: unknown;

  for (let attempt = 0; attempt < 8; attempt++) {
    try {
      const result = await instance.publicDecrypt([handle]);
      const clearValue =
        result.clearValues?.[handle] ??
        result.clearValues?.[handle.toLowerCase()] ??
        Object.values(result.clearValues ?? {})[0];

      return {
        clearValue,
        decryptionProof: result.decryptionProof,
      };
    } catch (err: any) {
      lastErr = err;
      const msg = String(err?.message || err || "").toLowerCase();
      const isSyncLag =
        msg.includes("not allowed for public decryption") ||
        msg.includes("not ready") ||
        msg.includes("404") ||
        msg.includes("503") ||
        msg.includes("timeout");

      if (!isSyncLag || attempt === 7) throw err;
      await sleep(1500);
    }
  }

  throw lastErr;
}
