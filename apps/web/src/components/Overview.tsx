import { ArrowUpRight, Cpu, DollarSign, Layers, ShieldCheck } from "lucide-react";
import { formatToken, type DashboardStats, type Provider } from "../lib/api.ts";

interface OverviewProps {
  stats: DashboardStats | null;
  providers: Provider[];
  tokenSymbol: string;
  onGoPlayground: () => void;
}

export function Overview({ stats, providers, tokenSymbol, onGoPlayground }: OverviewProps) {
  const cards = [
    {
      label: "Total Calls Metered",
      value: stats ? String(stats.totalCalls) : "0",
      sub: `${stats?.pendingVouchers ?? 0} pending off-chain`,
      icon: Cpu,
    },
    {
      label: `Volume Settled (${tokenSymbol})`,
      value: stats ? formatToken(stats.totalSettledStroops, tokenSymbol) : formatToken(0, tokenSymbol),
      sub: `Pending: ${stats ? formatToken(stats.totalPendingStroops, tokenSymbol) : formatToken(0, tokenSymbol)}`,
      icon: DollarSign,
    },
    {
      label: "Compression Ratio",
      value: stats ? `${stats.compressionRatio}x` : "1x",
      sub: `${stats?.settlementBatches ?? 0} on-chain batch(es)`,
      icon: Layers,
    },
    {
      label: "Active Metered Vaults",
      value: stats ? String(stats.activeVaults) : "0",
      sub: `${stats?.totalVaults ?? 0} total vaults created`,
      icon: ShieldCheck,
    },
  ];

  return (
    <div className="space-y-8">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {cards.map(({ label, value, sub, icon: Icon }) => (
          <div
            key={label}
            className="rounded-xl border border-slate-800 bg-slate-900/60 p-5"
          >
            <div className="flex items-center justify-between text-slate-400">
              <span className="text-xs font-medium uppercase tracking-wider">{label}</span>
              <Icon className="h-4 w-4 text-emerald-400" />
            </div>
            <div className="mt-2 text-2xl font-semibold text-white">{value}</div>
            <div className="mt-1 text-xs text-slate-400">{sub}</div>
          </div>
        ))}
      </div>

      <div className="rounded-xl border border-slate-800 bg-slate-900/60">
        <div className="flex items-center justify-between border-b border-slate-800 px-6 py-4">
          <div>
            <h2 className="text-base font-semibold text-white">
              Registered Metered API Providers
            </h2>
            <p className="text-xs text-slate-400">
              Sub-cent pay-per-call services gated by HTTP 402 + Soroban Ed25519 vouchers
            </p>
          </div>
          <button
            onClick={onGoPlayground}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400"
          >
            Open 402 Playground
            <ArrowUpRight className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="divide-y divide-slate-800/80">
          {providers.map((p) => (
            <div
              key={p.id}
              className="flex flex-col gap-3 px-6 py-4 sm:flex-row sm:items-center sm:justify-between"
            >
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-medium text-white">{p.name}</span>
                  <code className="rounded bg-slate-800 px-2 py-0.5 text-xs text-emerald-300">
                    {p.endpoint_base}
                  </code>
                </div>
                <p className="mt-1 text-xs text-slate-400">{p.description}</p>
              </div>
              <div className="text-left sm:text-right">
                <div className="text-sm font-semibold text-emerald-400">
                  {formatToken(p.price_per_call, tokenSymbol)} / call
                </div>
                <div className="text-xs text-slate-500">
                  {p.price_per_call} stroops
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
