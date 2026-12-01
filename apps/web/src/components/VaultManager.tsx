import { generateAgentKeypair } from "@flux402/sdk";
import { KeyRound, Lock, Plus, RefreshCw } from "lucide-react";
import { useState } from "react";
import { api, formatUsdc, type Provider, type Vault } from "../lib/api.ts";
import { signSorobanTransaction } from "../lib/wallet.ts";

interface VaultManagerProps {
  vaults: Vault[];
  providers: Provider[];
  walletAddress: string;
  walletSource: "freighter" | "demo";
  sorobanMode: "soroban-rpc" | "sandbox";
  onChanged: () => Promise<void>;
}

export function VaultManager({
  vaults,
  providers,
  walletAddress,
  walletSource,
  sorobanMode,
  onChanged,
}: VaultManagerProps) {
  const [providerId, setProviderId] = useState<number>(providers[0]?.id ?? 1);
  const [depositUsdc, setDepositUsdc] = useState("0.05");
  const [maxSpendUsdc, setMaxSpendUsdc] = useState("0.05");
  const [signerPubkey, setSignerPubkey] = useState("");
  const [generatedPrivkey, setGeneratedPrivkey] = useState<string | null>(null);
  const [signOnChain, setSignOnChain] = useState(false);
  const [txHash, setTxHash] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const canSignOnChain = walletSource === "freighter" && sorobanMode === "soroban-rpc";

  const handleGenerateKey = async () => {
    const kp = await generateAgentKeypair();
    setSignerPubkey(kp.publicKeyHex);
    setGeneratedPrivkey(kp.privateKeyHex);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    setTxHash(null);
    try {
      let pub = signerPubkey.trim();
      if (!pub) {
        const kp = await generateAgentKeypair();
        pub = kp.publicKeyHex;
        setSignerPubkey(pub);
        setGeneratedPrivkey(kp.privateKeyHex);
      }
      const deposited = String(Math.round(Number(depositUsdc) * 10_000_000));
      const maxSpend = String(Math.round(Number(maxSpendUsdc) * 10_000_000));

      if (signOnChain && canSignOnChain) {
        const prep = await api.prepareOpenVaultTx({
          consumer: walletAddress,
          providerId,
          signerPubkey: pub,
          deposited,
          maxSpend,
        });
        const signedXdr = await signSorobanTransaction(prep.xdr, prep.networkPassphrase);
        const submitted = await api.submitSignedTx(signedXdr);
        setTxHash(submitted.hash);
      }

      await api.createVault({
        consumer: walletAddress,
        providerId,
        signerPubkey: pub,
        deposited,
        maxSpend,
      });
      await onChanged();
      setMsg(
        signOnChain && canSignOnChain
          ? "Metered vault opened on Stellar Testnet & registered locally."
          : "Metered vault opened.",
      );
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Failed to open vault");
    } finally {
      setBusy(false);
    }
  };

  const handleTopUp = async (id: number) => {
    setBusy(true);
    try {
      await api.topUpVault(id, "100000");
      await onChanged();
    } finally {
      setBusy(false);
    }
  };

  const handleClose = async (id: number) => {
    setBusy(true);
    try {
      await api.requestCloseVault(id);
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
        <h2 className="text-base font-semibold text-white">Open Metered Vault</h2>
        <p className="text-xs text-slate-400">
          Lock tokens with an explicit spend cap and bind an AI agent Ed25519 signing key.
        </p>

        <div>
          <label className="block text-xs font-medium text-slate-300">Provider</label>
          <select
            value={providerId}
            onChange={(e) => setProviderId(Number(e.target.value))}
            className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
          >
            {providers.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({formatUsdc(p.price_per_call)}/call)
              </option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-slate-300">Deposit (USDC)</label>
            <input
              type="number"
              step="0.001"
              min="0.001"
              value={depositUsdc}
              onChange={(e) => setDepositUsdc(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-300">Max Cap (USDC)</label>
            <input
              type="number"
              step="0.001"
              min="0.001"
              value={maxSpendUsdc}
              onChange={(e) => setMaxSpendUsdc(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            />
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between">
            <label className="block text-xs font-medium text-slate-300">
              Agent Ed25519 Pubkey (hex)
            </label>
            <button
              type="button"
              onClick={handleGenerateKey}
              className="inline-flex items-center gap-1 text-xs text-emerald-400 hover:underline"
            >
              <KeyRound className="h-3 w-3" />
              Generate
            </button>
          </div>
          <input
            type="text"
            placeholder="Auto-generated if empty"
            value={signerPubkey}
            onChange={(e) => setSignerPubkey(e.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-white"
          />
          {generatedPrivkey && (
            <p className="mt-1 break-all rounded bg-slate-950 p-2 font-mono text-[10px] text-amber-300">
              Agent Secret Key: {generatedPrivkey}
            </p>
          )}
        </div>

        {canSignOnChain && (
          <label className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
            <input
              type="checkbox"
              checked={signOnChain}
              onChange={(e) => setSignOnChain(e.target.checked)}
              className="accent-emerald-500"
            />
            Sign &amp; submit on Stellar Testnet (Freighter)
          </label>
        )}

        <button
          type="submit"
          disabled={busy}
          className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-500 px-4 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-50"
        >
          <Plus className="h-4 w-4" />
          Open Metered Vault
        </button>

        {msg && <p className="text-xs text-emerald-300">{msg}</p>}
        {txHash && (
          <a
            href={`https://stellar.expert/explorer/testnet/tx/${txHash}`}
            target="_blank"
            rel="noreferrer"
            className="block break-all text-xs text-sky-400 underline"
          >
            Testnet Tx: {txHash}
          </a>
        )}
      </form>

      <div className="space-y-4 lg:col-span-2">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-white">Active &amp; Historical Vaults</h2>
          <span className="text-xs text-slate-400">{vaults.length} vault(s)</span>
        </div>

        {vaults.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-800 p-8 text-center text-sm text-slate-400">
            No vaults yet. Open one on the left or launch an agent in the 402 AI Playground.
          </div>
        ) : (
          vaults.map((v) => {
            const dep = Number(v.deposited);
            const pend = Number(v.pending_cumulative);
            const settled = Number(v.settled);
            const pct = dep > 0 ? Math.min(100, Math.round((pend / dep) * 100)) : 0;

            return (
              <div
                key={v.id}
                className="rounded-xl border border-slate-800 bg-slate-900/60 p-5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold text-white">Vault #{v.id}</span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                        v.status === "Active"
                          ? "bg-emerald-500/15 text-emerald-300"
                          : "bg-amber-500/15 text-amber-300"
                      }`}
                    >
                      {v.status}
                    </span>
                    <span className="text-xs text-slate-500">Nonce #{v.last_nonce}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    {v.status === "Active" && (
                      <>
                        <button
                          onClick={() => handleTopUp(v.id)}
                          disabled={busy}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs text-slate-200 hover:bg-slate-700"
                        >
                          <RefreshCw className="h-3 w-3" />
                          +$0.01 Top-Up
                        </button>
                        <button
                          onClick={() => handleClose(v.id)}
                          disabled={busy}
                          className="inline-flex items-center gap-1 rounded-md border border-rose-500/30 bg-rose-500/10 px-2.5 py-1 text-xs text-rose-300 hover:bg-rose-500/20"
                        >
                          <Lock className="h-3 w-3" />
                          Request Close
                        </button>
                      </>
                    )}
                  </div>
                </div>

                <div className="mt-4 grid grid-cols-3 gap-4 text-xs">
                  <div>
                    <div className="text-slate-400">Deposited</div>
                    <div className="mt-0.5 font-semibold text-white">
                      {formatUsdc(v.deposited)}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-400">Metered (Pending)</div>
                    <div className="mt-0.5 font-semibold text-amber-300">
                      {formatUsdc(pend - settled)}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-400">Settled On-Chain</div>
                    <div className="mt-0.5 font-semibold text-emerald-400">
                      {formatUsdc(v.settled)}
                    </div>
                  </div>
                </div>

                <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-slate-800">
                  <div
                    className="h-full bg-emerald-500 transition-all"
                    style={{ width: `${pct}%` }}
                  />
                </div>
                <div className="mt-1.5 flex justify-between text-[11px] text-slate-500">
                  <span>Pubkey: {v.signer_pubkey.slice(0, 16)}...</span>
                  <span>{pct}% of deposit utilized</span>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
