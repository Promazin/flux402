import { useCallback, useEffect, useState } from "react";
import { Activity, Layers, Server, Terminal, Vault as VaultIcon, Wallet, Zap } from "lucide-react";
import { Overview } from "./components/Overview.tsx";
import { Playground } from "./components/Playground.tsx";
import { ProviderOnboarding } from "./components/ProviderOnboarding.tsx";
import { SettlementExplorer } from "./components/SettlementExplorer.tsx";
import { VaultManager } from "./components/VaultManager.tsx";
import {
  api,
  type ChainEvent,
  type DashboardStats,
  type Provider,
  type Settlement,
  type Vault,
} from "./lib/api.ts";
import { connectStellarWallet, shortAddress, type ConnectedWallet } from "./lib/wallet.ts";

type Tab = "overview" | "vaults" | "providers" | "playground" | "settlements";

const DEFAULT_WALLET = "GCONSUMERFLUX402DEMOACCOUNTXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX";

export default function App() {
  const [tab, setTab] = useState<Tab>("overview");
  const [wallet, setWallet] = useState<ConnectedWallet | null>(null);
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [providers, setProviders] = useState<Provider[]>([]);
  const [vaults, setVaults] = useState<Vault[]>([]);
  const [settlements, setSettlements] = useState<Settlement[]>([]);
  const [events, setEvents] = useState<ChainEvent[]>([]);
  const [error, setError] = useState<string | null>(null);

  const refreshAll = useCallback(async () => {
    try {
      const [s, p, v, st, ev] = await Promise.all([
        api.getStats(),
        api.getProviders(),
        api.getVaults(),
        api.getSettlements(),
        api.getEvents(),
      ]);
      setStats(s);
      setProviders(p.providers);
      setVaults(v.vaults);
      setSettlements(st.settlements);
      setEvents(ev.events);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to reach Flux402 API");
    }
  }, []);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  const handleConnect = async () => {
    const connected = await connectStellarWallet();
    setWallet(connected);
  };

  const activeAddress = wallet?.address ?? DEFAULT_WALLET;
  const tokenSymbol = stats?.tokenSymbol ?? "XLM";

  const navItems: { id: Tab; label: string; icon: typeof Activity }[] = [
    { id: "overview", label: "Overview", icon: Activity },
    { id: "vaults", label: "Metered Vaults", icon: VaultIcon },
    { id: "providers", label: "Providers", icon: Server },
    { id: "playground", label: "402 AI Playground", icon: Terminal },
    { id: "settlements", label: "Settlements & Events", icon: Layers },
  ];

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="border-b border-slate-800/80 bg-slate-950/90 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-400 ring-1 ring-emerald-500/30">
              <Zap className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-lg font-semibold tracking-tight">Flux402</span>
                <span className="rounded-full bg-emerald-500/10 px-2 py-0.5 text-xs font-medium text-emerald-400 ring-1 ring-emerald-500/20">
                  Stellar / Soroban
                </span>
              </div>
              <p className="text-xs text-slate-400">
                Sub-cent HTTP 402 Pay-Per-Call &amp; AI Agent Settlement Rail
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            {stats && (
              <span className="hidden rounded-md border border-slate-800 bg-slate-900 px-2.5 py-1 text-xs text-slate-300 sm:inline-flex">
                Mode: <strong className="ml-1 text-emerald-400">{stats.indexer.mode}</strong>
              </span>
            )}
            <button
              onClick={handleConnect}
              className="inline-flex items-center gap-2 rounded-lg bg-slate-800 px-3.5 py-2 text-xs font-medium text-slate-100 ring-1 ring-slate-700 transition hover:bg-slate-700"
            >
              <Wallet className="h-4 w-4 text-emerald-400" />
              {wallet
                ? `${shortAddress(wallet.address)} (${wallet.source})`
                : "Connect Stellar Wallet"}
            </button>
          </div>
        </div>

        <nav className="mx-auto flex max-w-7xl gap-1 overflow-x-auto px-6">
          {navItems.map(({ id, label, icon: Icon }) => {
            const active = tab === id;
            return (
              <button
                key={id}
                onClick={() => setTab(id)}
                className={`inline-flex items-center gap-2 whitespace-nowrap border-b-2 px-4 py-2.5 text-sm font-medium transition ${
                  active
                    ? "border-emerald-400 text-emerald-400"
                    : "border-transparent text-slate-400 hover:text-slate-200"
                }`}
              >
                <Icon className="h-4 w-4" />
                {label}
              </button>
            );
          })}
        </nav>
      </header>

      <main className="mx-auto max-w-7xl px-6 py-8">
        {error && (
          <div className="mb-6 rounded-lg border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-300">
            API connection notice: {error}
          </div>
        )}

        {tab === "overview" && (
          <Overview
            stats={stats}
            providers={providers}
            tokenSymbol={tokenSymbol}
            onGoPlayground={() => setTab("playground")}
          />
        )}

        {tab === "vaults" && (
          <VaultManager
            vaults={vaults}
            providers={providers}
            walletAddress={activeAddress}
            walletSource={wallet?.source ?? "demo"}
            sorobanMode={stats?.indexer.mode ?? "sandbox"}
            tokenSymbol={tokenSymbol}
            onChanged={refreshAll}
          />
        )}

        {tab === "providers" && (
          <ProviderOnboarding
            providers={providers}
            walletAddress={activeAddress}
            walletSource={wallet?.source ?? "demo"}
            registryContractId={stats?.registryContractId}
            tokenSymbol={tokenSymbol}
            onChanged={refreshAll}
          />
        )}

        {tab === "playground" && (
          <Playground
            providers={providers}
            domainId={stats?.domainId ?? "ab".repeat(32)}
            walletAddress={activeAddress}
            tokenSymbol={tokenSymbol}
            onActivity={refreshAll}
          />
        )}

        {tab === "settlements" && (
          <SettlementExplorer
            stats={stats}
            settlements={settlements}
            events={events}
            walletAddress={activeAddress}
            walletSource={wallet?.source ?? "demo"}
            sorobanMode={stats?.indexer.mode ?? "sandbox"}
            tokenSymbol={tokenSymbol}
            onSettled={refreshAll}
          />
        )}
      </main>
    </div>
  );
}
