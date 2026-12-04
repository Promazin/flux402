import { CheckCircle2, Layers } from "lucide-react";
import { useState } from "react";
import {
  api,
  formatToken,
  type ChainEvent,
  type DashboardStats,
  type Settlement,
} from "../lib/api.ts";
import { signSorobanTransaction } from "../lib/wallet.ts";

interface SettlementExplorerProps {
  stats: DashboardStats | null;
  settlements: Settlement[];
  events: ChainEvent[];
  walletAddress: string;
  walletSource: "freighter" | "demo";
  sorobanMode: "soroban-rpc" | "sandbox";
  tokenSymbol: string;
  onSettled: () => Promise<void>;
}

export function SettlementExplorer({
  stats,
  settlements,
  events,
  walletAddress,
  walletSource,
  sorobanMode,
  tokenSymbol,
  onSettled,
}: SettlementExplorerProps) {
  const [busy, setBusy] = useState(false);
  const [resultMsg, setResultMsg] = useState<string | null>(null);
  const canSettleFreighter =
    walletSource === "freighter" && sorobanMode === "soroban-rpc";

  const handleBatchSettle = async () => {
    setBusy(true);
    setResultMsg(null);
    try {
      const res = await api.runBatchSettlement();
      await onSettled();
      const parts: string[] = [];
      if (res.settledVouchers > 0) {
        parts.push(
          `Settled ${res.settledVouchers} off-chain voucher(s) across ${res.settledVaults} vault(s) (${formatToken(res.totalDeltaStroops, tokenSymbol)}).`,
        );
      } else {
        parts.push("No pending off-chain vouchers settled.");
      }
      if (res.skippedExpired) {
        parts.push(`Skipped ${res.skippedExpired} expired vault(s).`);
      }
      if (res.errors?.length) {
        parts.push(`Warnings: ${res.errors.join("; ")}`);
      }
      setResultMsg(parts.join(" "));
    } catch (err) {
      setResultMsg(err instanceof Error ? err.message : "Batch settlement failed");
    } finally {
      setBusy(false);
    }
  };

  const handleFreighterSettle = async () => {
    setBusy(true);
    setResultMsg(null);
    try {
      const prep = await api.prepareBatchSettleTx(walletAddress);
      const signedXdr = await signSorobanTransaction(prep.xdr, prep.networkPassphrase);
      const submitted = await api.submitSignedTx(signedXdr);
      await onSettled();
      setResultMsg(
        `Submitted on-chain batch_settle (${prep.voucherCount} vault(s)) — tx: ${submitted.hash}`,
      );
    } catch (err) {
      setResultMsg(err instanceof Error ? err.message : "Freighter settlement failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col gap-4 rounded-xl border border-slate-800 bg-slate-900/60 p-6 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-base font-semibold text-white">
            Soroban Batch Settlement Engine
          </h2>
          <p className="mt-1 text-xs text-slate-400">
            Compresses N signed off-chain API vouchers per vault into a single{" "}
            <code className="text-emerald-300">batch_settle</code> transaction. Pending:{" "}
            <strong className="text-amber-300">
              {stats ? `${stats.pendingVouchers} calls (${formatToken(stats.totalPendingStroops, tokenSymbol)})` : "0"}
            </strong>
          </p>
          {resultMsg && <p className="mt-2 text-xs text-emerald-400">{resultMsg}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canSettleFreighter && (
            <button
              onClick={handleFreighterSettle}
              disabled={busy}
              className="inline-flex items-center gap-2 rounded-lg border border-sky-500/40 bg-sky-500/15 px-4 py-2.5 text-sm font-semibold text-sky-300 transition hover:bg-sky-500/25 disabled:opacity-50"
            >
              <Layers className="h-4 w-4" />
              Settle My On-Chain Vaults (Freighter)
            </button>
          )}
          <button
            onClick={handleBatchSettle}
            disabled={busy}
            className="inline-flex items-center gap-2 rounded-lg bg-emerald-500 px-4 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-50"
          >
            <Layers className="h-4 w-4" />
            {busy ? "Settling..." : "Run Batch Settlement"}
          </button>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-800 bg-slate-900/60">
          <div className="border-b border-slate-800 px-5 py-3.5">
            <h3 className="text-sm font-semibold text-white">Settlement Batches</h3>
          </div>
          <div className="divide-y divide-slate-800/80">
            {settlements.length === 0 ? (
              <div className="p-6 text-xs text-slate-400">
                No settlement batches recorded yet.
              </div>
            ) : (
              settlements.map((s) => (
                <div key={s.id} className="px-5 py-3.5 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-400">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Batch #{s.id} ({s.voucher_count} calls compressed)
                    </span>
                    <span className="font-semibold text-white">
                      {formatToken(s.total_delta, tokenSymbol)}
                    </span>
                  </div>
                  <div className="mt-1 font-mono text-[11px] text-slate-400">
                    tx: {s.tx_hash.slice(0, 24)}... ({s.mode})
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-900/60">
          <div className="border-b border-slate-800 px-5 py-3.5">
            <h3 className="text-sm font-semibold text-white">Indexed Soroban Events</h3>
          </div>
          <div className="max-h-96 divide-y divide-slate-800/80 overflow-y-auto">
            {events.length === 0 ? (
              <div className="p-6 text-xs text-slate-400">
                No indexed contract events yet.
              </div>
            ) : (
              events.map((ev) => (
                <div key={ev.id} className="px-5 py-3 text-xs">
                  <div className="flex items-center justify-between">
                    <code className="rounded bg-slate-800 px-2 py-0.5 text-emerald-300">
                      {ev.event_type}
                    </code>
                    <span className="text-slate-500">Ledger #{ev.ledger}</span>
                  </div>
                  <pre className="mt-1.5 overflow-x-auto text-[11px] text-slate-400">
                    {ev.payload_json}
                  </pre>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
