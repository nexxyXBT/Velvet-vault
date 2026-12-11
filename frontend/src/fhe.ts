let fheInstancePromise: Promise<any> | null = null;

export function getFheInstance(): Promise<any> {
  if (!fheInstancePromise) {
    fheInstancePromise = (async () => {
      const { initSDK, createInstance, SepoliaConfig } = await import(
        "@zama-fhe/relayer-sdk/web"
      );
      await initSDK();
      const network =
        (window as any).ethereum ?? "https://ethereum-sepolia-rpc.publicnode.com";
      return createInstance({
        ...SepoliaConfig,
        network,
      });
    })();
  }
  return fheInstancePromise;
}

export async function publicDecryptHandle(handle: string): Promise<{
  clearValue: unknown;
  decryptionProof: string;
}> {
  const instance = await getFheInstance();
  const result = await instance.publicDecrypt([handle]);
  const clearValue =
    result.clearValues?.[handle] ??
    result.clearValues?.[handle.toLowerCase()] ??
    Object.values(result.clearValues ?? {})[0];

  return {
    clearValue,
    decryptionProof: result.decryptionProof,
  };
}
