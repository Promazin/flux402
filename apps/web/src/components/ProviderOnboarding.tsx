import { PauseCircle, PlayCircle, Plus, Server } from "lucide-react";
import { useState } from "react";
import { api, formatUsdc, type Provider } from "../lib/api.ts";

interface ProviderOnboardingProps {
  providers: Provider[];
  walletAddress: string;
  onChanged: () => Promise<void>;
}

export function ProviderOnboarding({
  providers,
  walletAddress,
  onChanged,
}: ProviderOnboardingProps) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [endpointBase, setEndpointBase] = useState("/v1/custom/service");
  const [upstreamUrl, setUpstreamUrl] = useState("");
  const [priceUsdc, setPriceUsdc] = useState("0.0004");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      const pricePerCall = String(Math.max(1, Math.round(Number(priceUsdc) * 10_000_000)));
      const { provider } = await api.createProvider({
        name,
        description,
        owner: walletAddress,
        payout: walletAddress,
        endpointBase,
        upstreamUrl: upstreamUrl.trim(),
        pricePerCall,
      });
      setName("");
      setDescription("");
      setUpstreamUrl("");
      setMsg(`Registered provider #${provider.id}. Metered proxy ready at /v1/proxy/${provider.id}`);
      await onChanged();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Failed to register provider");
    } finally {
      setBusy(false);
    }
  };

  const handleToggle = async (p: Provider) => {
    setBusy(true);
    try {
      await api.setProviderStatus(p.id, !p.active);
      await onChanged();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid gap-8 lg:grid-cols-3">
      <form
        onSubmit={handleCreate}
        className="space-y-4 rounded-xl border border-slate-800 bg-slate-900/60 p-6 lg:col-span-1"
      >
        <div className="flex items-center gap-2">
          <Server className="h-4 w-4 text-emerald-400" />
          <h2 className="text-base font-semibold text-white">Onboard API Provider</h2>
        </div>
        <p className="text-xs text-slate-400">
          Monetize any HTTP endpoint behind Flux402&apos;s pay-per-call gateway (`/v1/proxy/:id`).
        </p>

        <div>
          <label className="block text-xs font-medium text-slate-300">Service Name</label>
          <input
            required
            placeholder="e.g. Vector Embeddings API"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-300">Description</label>
          <textarea
            required
            rows={2}
            placeholder="What does this API compute?"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-slate-300">Endpoint Path</label>
            <input
              required
              value={endpointBase}
              onChange={(e) => setEndpointBase(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-white"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-300">Price (USDC/call)</label>
            <input
              type="number"
              step="0.0001"
              min="0.0001"
              value={priceUsdc}
              onChange={(e) => setPriceUsdc(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-300">
            Upstream URL (optional)
          </label>
          <input
            type="url"
            placeholder="https://your-api.example.com/v1/infer"
            value={upstreamUrl}
            onChange={(e) => setUpstreamUrl(e.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-white"
          />
        </div>

        <button
          type="submit"
          disabled={busy}
          className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-500 px-4 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-50"
        >
          <Plus className="h-4 w-4" />
          Register Metered Endpoint
        </button>

        {msg && <p className="text-xs text-emerald-300">{msg}</p>}
      </form>

      <div className="space-y-3 lg:col-span-2">
        <h2 className="text-base font-semibold text-white">All Registered Providers</h2>
        {providers.map((p) => (
          <div
            key={p.id}
            className="flex flex-col gap-3 rounded-xl border border-slate-800 bg-slate-900/60 p-5 sm:flex-row sm:items-center sm:justify-between"
          >
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-white">{p.name}</span>
                <span
                  className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                    p.active
                      ? "bg-emerald-500/15 text-emerald-300"
                      : "bg-slate-800 text-slate-400"
                  }`}
                >
                  {p.active ? "Active" : "Paused"}
                </span>
                <code className="rounded bg-slate-800 px-2 py-0.5 text-xs text-emerald-300">
                  /v1/proxy/{p.id}
                </code>
              </div>
              <p className="mt-1 text-xs text-slate-400">{p.description}</p>
              <p className="mt-1 font-mono text-[11px] text-slate-500">
                Upstream: {p.upstream_url || "sandbox-echo"} · {formatUsdc(p.price_per_call)}/call
              </p>
            </div>

            <button
              onClick={() => handleToggle(p)}
              disabled={busy}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
            >
              {p.active ? (
                <>
                  <PauseCircle className="h-3.5 w-3.5 text-amber-300" />
                  Pause
                </>
              ) : (
                <>
                  <PlayCircle className="h-3.5 w-3.5 text-emerald-400" />
                  Activate
                </>
              )}
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
