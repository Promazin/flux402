import {
  Address,
  Contract,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  xdr,
} from "@stellar/stellar-sdk";
import type { SignedVoucher } from "./types.js";
import { hexToBytes } from "./voucher.js";

/**
 * Encodes a SignedVoucher into a Soroban `ScVal` struct map matching
 * `contracts/meter-vault/src/types.rs::Voucher`.
 * Map keys MUST be sorted alphabetically per Soroban XDR specification.
 */
export function voucherToScVal(voucher: SignedVoucher): xdr.ScVal {
  const sigBytes = hexToBytes(voucher.signature);
  if (sigBytes.length !== 64) {
    throw new Error(`Expected 64-byte signature, got ${sigBytes.length}`);
  }

  return xdr.ScVal.scvMap([
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol("cumulative_amount"),
      val: nativeToScVal(BigInt(voucher.cumulativeAmount), { type: "i128" }),
    }),
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol("expires_at"),
      val: nativeToScVal(BigInt(voucher.expiresAt), { type: "u64" }),
    }),
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol("nonce"),
      val: nativeToScVal(BigInt(voucher.nonce), { type: "u64" }),
    }),
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol("signature"),
      val: xdr.ScVal.scvBytes(sigBytes as unknown as Parameters<typeof xdr.ScVal.scvBytes>[0]),
    }),
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol("vault_id"),
      val: nativeToScVal(BigInt(voucher.vaultId), { type: "u64" }),
    }),
  ]);
}

export interface OpenVaultTxParams {
  rpcUrl: string;
  networkPassphrase: string;
  vaultContractId: string;
  consumer: string;
  provider: string;
  signerPubkeyHex: string;
  deposit: string | bigint;
  maxSpend: string | bigint;
}

export async function buildOpenVaultTx(params: OpenVaultTxParams): Promise<{
  xdr: string;
}> {
  const server = new rpc.Server(params.rpcUrl);
  const account = await server.getAccount(params.consumer);
  const contract = new Contract(params.vaultContractId);
  const pubBytes = hexToBytes(params.signerPubkeyHex);
  if (pubBytes.length !== 32) {
    throw new Error(`Expected 32-byte signer pubkey, got ${pubBytes.length}`);
  }

  const tx = new TransactionBuilder(account, {
    fee: "100000",
    networkPassphrase: params.networkPassphrase,
  })
    .addOperation(
      contract.call(
        "open_vault",
        new Address(params.consumer).toScVal(),
        new Address(params.provider).toScVal(),
        xdr.ScVal.scvBytes(pubBytes as unknown as Parameters<typeof xdr.ScVal.scvBytes>[0]),
        nativeToScVal(BigInt(params.deposit), { type: "i128" }),
        nativeToScVal(BigInt(params.maxSpend), { type: "i128" }),
      ),
    )
    .setTimeout(120)
    .build();

  const prepared = await server.prepareTransaction(tx);
  return { xdr: prepared.toXDR() };
}

export interface BatchSettleTxParams {
  rpcUrl: string;
  networkPassphrase: string;
  vaultContractId: string;
  provider: string;
  vouchers: SignedVoucher[];
}

export async function buildBatchSettleTx(params: BatchSettleTxParams): Promise<{
  xdr: string;
}> {
  const server = new rpc.Server(params.rpcUrl);
  const account = await server.getAccount(params.provider);
  const contract = new Contract(params.vaultContractId);

  const voucherVec = xdr.ScVal.scvVec(params.vouchers.map(voucherToScVal));

  const tx = new TransactionBuilder(account, {
    fee: "100000",
    networkPassphrase: params.networkPassphrase,
  })
    .addOperation(
      contract.call(
        "batch_settle",
        new Address(params.provider).toScVal(),
        voucherVec,
      ),
    )
    .setTimeout(120)
    .build();

  const prepared = await server.prepareTransaction(tx);
  return { xdr: prepared.toXDR() };
}

export async function submitSignedTx(params: {
  rpcUrl: string;
  networkPassphrase: string;
  signedXdr: string;
  maxPolls?: number;
}): Promise<{ hash: string; status: string; ledger?: number }> {
  const server = new rpc.Server(params.rpcUrl);
  const tx = TransactionBuilder.fromXDR(params.signedXdr, params.networkPassphrase);
  const sendRes = await server.sendTransaction(tx);
  if (sendRes.status === "ERROR") {
    throw new Error(`Soroban sendTransaction failed: ${JSON.stringify(sendRes.errorResult)}`);
  }

  const maxPolls = params.maxPolls ?? 20;
  for (let i = 0; i < maxPolls; i++) {
    const res = await server.getTransaction(sendRes.hash);
    if (res.status === "SUCCESS") {
      return { hash: sendRes.hash, status: res.status, ledger: res.ledger };
    }
    if (res.status === "FAILED") {
      throw new Error(`Transaction ${sendRes.hash} failed on-chain`);
    }
    await new Promise((r) => setTimeout(r, 1500));
  }

  return { hash: sendRes.hash, status: "PENDING" };
}
