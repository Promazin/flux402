import {
  Address,
  Contract,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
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

async function buildAndPrepareContractTx(params: {
  rpcUrl: string;
  networkPassphrase: string;
  contractId: string;
  sourceAccount: string;
  method: string;
  args: xdr.ScVal[];
}): Promise<{ xdr: string }> {
  const server = new rpc.Server(params.rpcUrl);
  const account = await server.getAccount(params.sourceAccount);
  const contract = new Contract(params.contractId);

  const tx = new TransactionBuilder(account, {
    fee: "100000",
    networkPassphrase: params.networkPassphrase,
  })
    .addOperation(contract.call(params.method, ...params.args))
    .setTimeout(120)
    .build();

  const prepared = await server.prepareTransaction(tx);
  return { xdr: prepared.toXDR() };
}

export async function buildTopUpTx(params: {
  rpcUrl: string;
  networkPassphrase: string;
  vaultContractId: string;
  consumer: string;
  vaultId: bigint | number | string;
  amount: bigint | number | string;
}): Promise<{ xdr: string }> {
  return buildAndPrepareContractTx({
    rpcUrl: params.rpcUrl,
    networkPassphrase: params.networkPassphrase,
    contractId: params.vaultContractId,
    sourceAccount: params.consumer,
    method: "top_up",
    args: [
      nativeToScVal(BigInt(params.vaultId), { type: "u64" }),
      nativeToScVal(BigInt(params.amount), { type: "i128" }),
    ],
  });
}

export async function buildUpdateSpendCapTx(params: {
  rpcUrl: string;
  networkPassphrase: string;
  vaultContractId: string;
  consumer: string;
  vaultId: bigint | number | string;
  newMaxSpend: bigint | number | string;
}): Promise<{ xdr: string }> {
  return buildAndPrepareContractTx({
    rpcUrl: params.rpcUrl,
    networkPassphrase: params.networkPassphrase,
    contractId: params.vaultContractId,
    sourceAccount: params.consumer,
    method: "update_spend_cap",
    args: [
      nativeToScVal(BigInt(params.vaultId), { type: "u64" }),
      nativeToScVal(BigInt(params.newMaxSpend), { type: "i128" }),
    ],
  });
}

export async function buildRequestCloseTx(params: {
  rpcUrl: string;
  networkPassphrase: string;
  vaultContractId: string;
  consumer: string;
  vaultId: bigint | number | string;
}): Promise<{ xdr: string }> {
  return buildAndPrepareContractTx({
    rpcUrl: params.rpcUrl,
    networkPassphrase: params.networkPassphrase,
    contractId: params.vaultContractId,
    sourceAccount: params.consumer,
    method: "request_close",
    args: [nativeToScVal(BigInt(params.vaultId), { type: "u64" })],
  });
}

export async function buildFinalizeCloseTx(params: {
  rpcUrl: string;
  networkPassphrase: string;
  vaultContractId: string;
  consumer: string;
  vaultId: bigint | number | string;
}): Promise<{ xdr: string }> {
  return buildAndPrepareContractTx({
    rpcUrl: params.rpcUrl,
    networkPassphrase: params.networkPassphrase,
    contractId: params.vaultContractId,
    sourceAccount: params.consumer,
    method: "finalize_close",
    args: [nativeToScVal(BigInt(params.vaultId), { type: "u64" })],
  });
}

export async function buildProviderCloseTx(params: {
  rpcUrl: string;
  networkPassphrase: string;
  vaultContractId: string;
  provider: string;
  vaultId: bigint | number | string;
}): Promise<{ xdr: string }> {
  return buildAndPrepareContractTx({
    rpcUrl: params.rpcUrl,
    networkPassphrase: params.networkPassphrase,
    contractId: params.vaultContractId,
    sourceAccount: params.provider,
    method: "provider_close",
    args: [nativeToScVal(BigInt(params.vaultId), { type: "u64" })],
  });
}

export async function buildRegisterProviderTx(params: {
  rpcUrl: string;
  networkPassphrase: string;
  registryContractId: string;
  owner: string;
  payout: string;
  metadataUri: string;
  pricePerUnit: bigint | number | string;
}): Promise<{ xdr: string }> {
  return buildAndPrepareContractTx({
    rpcUrl: params.rpcUrl,
    networkPassphrase: params.networkPassphrase,
    contractId: params.registryContractId,
    sourceAccount: params.owner,
    method: "register_provider",
    args: [
      new Address(params.owner).toScVal(),
      new Address(params.payout).toScVal(),
      nativeToScVal(params.metadataUri, { type: "string" }),
      nativeToScVal(BigInt(params.pricePerUnit), { type: "i128" }),
    ],
  });
}

export async function buildSetProviderStatusTx(params: {
  rpcUrl: string;
  networkPassphrase: string;
  registryContractId: string;
  caller: string;
  providerId: bigint | number | string;
  active: boolean;
}): Promise<{ xdr: string }> {
  return buildAndPrepareContractTx({
    rpcUrl: params.rpcUrl,
    networkPassphrase: params.networkPassphrase,
    contractId: params.registryContractId,
    sourceAccount: params.caller,
    method: "set_provider_status",
    args: [
      new Address(params.caller).toScVal(),
      nativeToScVal(BigInt(params.providerId), { type: "u64" }),
      nativeToScVal(params.active, { type: "bool" }),
    ],
  });
}

async function simulateContractRead<T>(params: {
  rpcUrl: string;
  networkPassphrase: string;
  contractId: string;
  sourceAccount: string;
  method: string;
  args: xdr.ScVal[];
}): Promise<T> {
  const server = new rpc.Server(params.rpcUrl);
  const account = await server.getAccount(params.sourceAccount);
  const contract = new Contract(params.contractId);

  const tx = new TransactionBuilder(account, {
    fee: "100",
    networkPassphrase: params.networkPassphrase,
  })
    .addOperation(contract.call(params.method, ...params.args))
    .setTimeout(30)
    .build();

  const sim = await server.simulateTransaction(tx);
  if (!rpc.Api.isSimulationSuccess(sim) || !sim.result?.retval) {
    throw new Error(`Simulation failed for ${params.method}`);
  }
  return scValToNative(sim.result.retval) as T;
}

export async function fetchOnChainVault(params: {
  rpcUrl: string;
  networkPassphrase: string;
  vaultContractId: string;
  sourceAccount: string;
  vaultId: bigint | number | string;
}): Promise<Record<string, unknown>> {
  return simulateContractRead<Record<string, unknown>>({
    rpcUrl: params.rpcUrl,
    networkPassphrase: params.networkPassphrase,
    contractId: params.vaultContractId,
    sourceAccount: params.sourceAccount,
    method: "get_vault",
    args: [nativeToScVal(BigInt(params.vaultId), { type: "u64" })],
  });
}

export async function fetchOnChainProvider(params: {
  rpcUrl: string;
  networkPassphrase: string;
  registryContractId: string;
  sourceAccount: string;
  providerId: bigint | number | string;
}): Promise<Record<string, unknown>> {
  return simulateContractRead<Record<string, unknown>>({
    rpcUrl: params.rpcUrl,
    networkPassphrase: params.networkPassphrase,
    contractId: params.registryContractId,
    sourceAccount: params.sourceAccount,
    method: "get_provider",
    args: [nativeToScVal(BigInt(params.providerId), { type: "u64" })],
  });
}

export async function submitSignedTx(params: {
  rpcUrl: string;
  networkPassphrase: string;
  signedXdr: string;
  maxPolls?: number;
}): Promise<{ hash: string; status: string; ledger?: number; returnValue?: unknown }> {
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
      const returnValue = res.returnValue ? scValToNative(res.returnValue) : undefined;
      return { hash: sendRes.hash, status: res.status, ledger: res.ledger, returnValue };
    }
    if (res.status === "FAILED") {
      throw new Error(`Transaction ${sendRes.hash} failed on-chain`);
    }
    await new Promise((r) => setTimeout(r, 1500));
  }

  return { hash: sendRes.hash, status: "PENDING" };
}
