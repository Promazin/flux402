export interface ConnectedWallet {
  address: string;
  source: "freighter" | "demo";
}

interface FreighterApi {
  isConnected?: () => Promise<boolean>;
  requestAccess?: () => Promise<{ address?: string } | string>;
  getAddress?: () => Promise<{ address?: string } | string>;
  signTransaction?: (
    xdr: string,
    opts?: { networkPassphrase?: string },
  ) => Promise<{ signedTxXdr?: string } | string>;
}

const DEMO_ADDRESS =
  "GCONSUMERFLUX402DEMOACCOUNTXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX";

export async function connectStellarWallet(): Promise<ConnectedWallet> {
  const w = window as unknown as { freighterApi?: FreighterApi };
  if (w.freighterApi?.requestAccess) {
    try {
      const res = await w.freighterApi.requestAccess();
      const addr = typeof res === "string" ? res : res?.address;
      if (addr) {
        return { address: addr, source: "freighter" };
      }
    } catch {
      // Fall through to demo address if user rejects or extension is locked
    }
  }
  return { address: DEMO_ADDRESS, source: "demo" };
}

export async function signSorobanTransaction(
  xdr: string,
  networkPassphrase: string,
): Promise<string> {
  const w = window as unknown as { freighterApi?: FreighterApi };
  if (!w.freighterApi?.signTransaction) {
    throw new Error("Freighter extension not available for transaction signing");
  }
  const res = await w.freighterApi.signTransaction(xdr, { networkPassphrase });
  const signed = typeof res === "string" ? res : res?.signedTxXdr;
  if (!signed) {
    throw new Error("Freighter did not return a signed XDR");
  }
  return signed;
}

export function shortAddress(addr: string): string {
  if (addr.length <= 14) return addr;
  return `${addr.slice(0, 6)}...${addr.slice(-6)}`;
}
