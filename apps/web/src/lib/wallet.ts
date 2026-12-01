export interface ConnectedWallet {
  address: string;
  source: "freighter" | "demo";
}

interface FreighterApi {
  isConnected?: () => Promise<boolean>;
  requestAccess?: () => Promise<{ address?: string } | string>;
  getAddress?: () => Promise<{ address?: string } | string>;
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

export function shortAddress(addr: string): string {
  if (addr.length <= 14) return addr;
  return `${addr.slice(0, 6)}...${addr.slice(-6)}`;
}
