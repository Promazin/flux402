import { Flux402Client, generateAgentKeypair, type AgentKeypair } from "@flux402/sdk";
import { Bot, Layers, Play, Repeat, Sparkles } from "lucide-react";
import { useState } from "react";
import { api, formatToken, type Provider } from "../lib/api.ts";

interface PlaygroundProps {
  providers: Provider[];
  domainId: string;
  walletAddress: string;
  tokenSymbol: string;
  onActivity: () => Promise<void>;
}

interface LogEntry {
  id: number;
  step: string;
  detail: string;
  tone: "info" | "warn" | "ok";
}

function getProviderCallUrl(provider: Provider): string {
  if (provider.endpoint_base.startsWith("/v1/metered/")) {
    return provider.endpoint_base;
  }
  return `/v1/proxy/${provider.id}`;
}

export function Playground({
  providers,
  domainId,
  walletAddress,
  tokenSymbol,
  onActivity,
}: PlaygroundProps) {
  const [selectedProviderId, setSelectedProviderId] = useState<number>(
    providers[0]?.id ?? 1,
  );
  const [promptText, setPromptText] = useState(
    "Stellar Soroban enables sub-cent pay-per-call AI agent settlement with 5-second finality and zero credit card minimums.",
  );
  const [agentKeypair, setAgentKeypair] = useState<AgentKeypair | null>(null);
  const [vaultId, setVaultId] = useState<number | null>(null);
  const [vaultProviderId, setVaultProviderId] = useState<number | null>(null);
  const [client, setClient] = useState<Flux402Client | null>(null);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [busy, setBusy] = useState(false);

  const selectedProvider =
    providers.find((p) => p.id === selectedProviderId) ?? providers[0];
  const targetEndpoint = selectedProvider
    ? getProviderCallUrl(selectedProvider)
    : "/v1/metered/summarize";
  const providerMismatch =
    vaultProviderId !== null && selectedProvider && vaultProviderId !== selectedProvider.id;

  const appendLog = (step: string, detail: string, tone: LogEntry["tone"] = "info") => {
    setLogs((prev) => [
      { id: Date.now() + Math.random(), step, detail, tone },
      ...prev.slice(0, 39),
    ]);
  };

  const handleProvisionAgent = async () => {
    setBusy(true);
    try {
      const kp = await generateAgentKeypair();
      const provider = selectedProvider ?? providers[0];
      const { vault } = await api.createVault({
        consumer: walletAddress,
        providerId: provider?.id ?? 1,
        signerPubkey: kp.publicKeyHex,
        deposited: "250000", // 0.025
        maxSpend: "250000",
      });

      const fxClient = new Flux402Client({
        vaultId: vault.id,
        domainId,
        privateKeyHex: kp.privateKeyHex,
        expectedProvider: provider?.payout,
        maxSpend: 250_000n,
        onPayment: ({ price, cumulativeAmount, nonce, voucher }) => {
          appendLog(
            "2. Ed25519 Signed 80B Voucher",
            `Nonce #${nonce.toString()} | +${formatToken(price, tokenSymbol)} (cum: ${formatToken(cumulativeAmount, tokenSymbol)}) | sig=${voucher.signature.slice(0, 20)}...`,
            "warn",
          );
        },
      });

      setAgentKeypair(kp);
      setVaultId(vault.id);
      setVaultProviderId(provider?.id ?? 1);
      setClient(fxClient);
      appendLog(
        "Agent Ready",
        `Vault #${vault.id} funded (${formatToken(250_000, tokenSymbol)}) for ${provider?.name ?? "Provider"} | Pubkey ${kp.publicKeyHex.slice(0, 16)}...`,
        "ok",
      );
      await onActivity();
    } catch (e) {
      appendLog("Provision Error", e instanceof Error ? e.message : String(e), "warn");
    } finally {
      setBusy(false);
    }
  };

  const sendOneCall = async () => {
    if (!client) return;
    appendLog("1. Request ->", `${targetEndpoint} (no voucher yet -> expecting 402)`, "info");

    const isGet = targetEndpoint === "/v1/metered/oracle";
    const res = await client.fetch(
      isGet ? `${targetEndpoint}?pair=XLM/USDC` : targetEndpoint,
      isGet
        ? { method: "GET" }
        : {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ text: promptText }),
          },
    );

    const body = await res.json();
    const remaining = res.headers.get("x-flux402-remaining") ?? "0";
    appendLog(
      `3. HTTP ${res.status} OK`,
      `Remaining: ${formatToken(remaining, tokenSymbol)} | Response: ${JSON.stringify(body)}`,
      "ok",
    );
  };

  const handleCall = async (count: number) => {
    if (!client) return;
    setBusy(true);
    try {
      for (let i = 0; i < count; i++) {
        await sendOneCall();
      }
      await onActivity();
    } catch (e) {
      appendLog("Call Error", e instanceof Error ? e.message : String(e), "warn");
    } finally {
      setBusy(false);
    }
  };

  const handleSettleNow = async () => {
    setBusy(true);
    try {
      const res = await api.runBatchSettlement();
      appendLog(
        "Batch Settled to Ledger",
        `Compressed ${res.settledVouchers} off-chain call(s) into ${res.settlements.length} batch (${formatToken(res.totalDeltaStroops, tokenSymbol)})`,
        "ok",
      );
      await onActivity();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid gap-8 lg:grid-cols-5">
      <div className="space-y-5 rounded-xl border border-slate-800 bg-slate-900/60 p-6 lg:col-span-2">
        <div className="flex items-center gap-2">
          <Bot className="h-5 w-5 text-emerald-400" />
          <h2 className="text-base font-semibold text-white">Autonomous AI Agent</h2>
        </div>
        <p className="text-xs text-slate-400">
          Spins up an in-browser Ed25519 agent keypair, opens a metered vault, and runs the
          HTTP 402 challenge-sign-retry protocol automatically.
        </p>

        <button
          onClick={handleProvisionAgent}
          disabled={busy}
          className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-500 px-4 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-50"
        >
          <Sparkles className="h-4 w-4" />
          {vaultId ? `Re-provision New Agent (Active: Vault #${vaultId})` : "Provision Agent & Open Vault"}
        </button>

        {agentKeypair && client && (
          <div className="rounded-lg border border-slate-800 bg-slate-950 p-3 text-xs">
            <div className="text-slate-400">
              Vault <strong className="text-white">#{vaultId}</strong> · Nonce{" "}
              <strong className="text-emerald-400">#{client.state.nonce.toString()}</strong>
            </div>
            <div className="mt-1 text-slate-400">
              Cumulative Signed:{" "}
              <strong className="text-amber-300">
                {formatToken(client.state.cumulativeAmount, tokenSymbol)}
              </strong>
            </div>
          </div>
        )}

        <div>
          <label className="block text-xs font-medium text-slate-300">Metered Endpoint</label>
          <select
            value={selectedProviderId}
            onChange={(e) => setSelectedProviderId(Number(e.target.value))}
            className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
          >
            {providers.map((p) => (
              <option key={p.id} value={p.id}>
                {getProviderCallUrl(p)} ({formatToken(p.price_per_call, tokenSymbol)})
              </option>
            ))}
          </select>
          {providerMismatch && (
            <p className="mt-1.5 text-[11px] text-amber-300">
              Active vault #{vaultId} is bound to provider #{vaultProviderId}. Re-provision to meter calls for this provider.
            </p>
          )}
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-300">Request Payload</label>
          <textarea
            rows={3}
            value={promptText}
            onChange={(e) => setPromptText(e.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <button
            onClick={() => handleCall(1)}
            disabled={!client || busy}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-800 px-3 py-2 text-xs font-semibold text-white ring-1 ring-slate-700 hover:bg-slate-700 disabled:opacity-40"
          >
            <Play className="h-3.5 w-3.5 text-emerald-400" />
            Send 1 Call
          </button>
          <button
            onClick={() => handleCall(5)}
            disabled={!client || busy}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-800 px-3 py-2 text-xs font-semibold text-white ring-1 ring-slate-700 hover:bg-slate-700 disabled:opacity-40"
          >
            <Repeat className="h-3.5 w-3.5 text-amber-400" />
            Burst 5 Calls
          </button>
        </div>

        <button
          onClick={handleSettleNow}
          disabled={busy}
          className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-40"
        >
          <Layers className="h-3.5 w-3.5" />
          Batch Settle Pending Calls to Ledger
        </button>
      </div>

      <div className="rounded-xl border border-slate-800 bg-slate-900/60 lg:col-span-3">
        <div className="border-b border-slate-800 px-5 py-4">
          <h3 className="text-sm font-semibold text-white">
            Live HTTP 402 Handshake &amp; Voucher Trace
          </h3>
          <p className="text-xs text-slate-400">
            Real-time log of 402 challenges, 80-byte Ed25519 signatures, and receipts
          </p>
        </div>
        <div className="max-h-[540px] divide-y divide-slate-800/70 overflow-y-auto p-2">
          {logs.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              Click &ldquo;Provision Agent &amp; Open Vault&rdquo; to start a live metered session.
            </div>
          ) : (
            logs.map((entry) => (
              <div key={entry.id} className="rounded-lg px-3 py-2.5 text-xs">
                <div
                  className={`font-semibold ${
                    entry.tone === "ok"
                      ? "text-emerald-400"
                      : entry.tone === "warn"
                        ? "text-amber-300"
                        : "text-sky-300"
                  }`}
                >
                  {entry.step}
                </div>
                <div className="mt-1 break-all font-mono text-[11px] text-slate-300">
                  {entry.detail}
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
