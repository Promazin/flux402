import * as ed from "@noble/ed25519";
import type { AgentKeypair, SignedVoucher, VoucherInput } from "./types.js";

export const VOUCHER_MAGIC = new TextEncoder().encode("FLUX402V"); // 8 bytes
export const VOUCHER_PAYLOAD_LENGTH = 80;

export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.startsWith("0x") ? hex.slice(2) : hex;
  if (clean.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(clean)) {
    throw new Error(`Invalid hex string: ${hex}`);
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function writeUint64BE(view: DataView, offset: number, value: bigint): void {
  if (value < 0n || value > 0xffff_ffff_ffff_ffffn) {
    throw new RangeError(`u64 out of range: ${value}`);
  }
  view.setBigUint64(offset, value, false);
}

function writeInt128BE(buf: Uint8Array, offset: number, value: bigint): void {
  const min = -(1n << 127n);
  const max = (1n << 127n) - 1n;
  if (value < min || value > max) {
    throw new RangeError(`i128 out of range: ${value}`);
  }
  let v = value < 0n ? (1n << 128n) + value : value;
  for (let i = 15; i >= 0; i--) {
    buf[offset + i] = Number(v & 0xffn);
    v >>= 8n;
  }
}

/**
 * Encodes the canonical 80-byte voucher payload matching Soroban `meter-vault`:
 * - [0..8]   "FLUX402V"
 * - [8..40]  domain_id (32 bytes)
 * - [40..48] vault_id (u64 big-endian)
 * - [48..64] cumulative_amount (i128 big-endian)
 * - [64..72] nonce (u64 big-endian)
 * - [72..80] expires_at (u64 big-endian)
 */
export function encodeVoucherPayload(input: VoucherInput): Uint8Array {
  const domainBytes = hexToBytes(input.domainId);
  if (domainBytes.length !== 32) {
    throw new Error(`domainId must be 32 bytes (64 hex chars), got ${domainBytes.length}`);
  }

  const buf = new Uint8Array(VOUCHER_PAYLOAD_LENGTH);
  const view = new DataView(buf.buffer);

  buf.set(VOUCHER_MAGIC, 0);
  buf.set(domainBytes, 8);
  writeUint64BE(view, 40, BigInt(input.vaultId));
  writeInt128BE(buf, 48, BigInt(input.cumulativeAmount));
  writeUint64BE(view, 64, BigInt(input.nonce));
  writeUint64BE(view, 72, BigInt(input.expiresAt ?? 0));

  return buf;
}

export async function generateAgentKeypair(): Promise<AgentKeypair> {
  const priv = ed.utils.randomPrivateKey();
  const pub = await ed.getPublicKeyAsync(priv);
  return {
    privateKeyHex: bytesToHex(priv),
    publicKeyHex: bytesToHex(pub),
  };
}

export async function signVoucher(
  input: VoucherInput,
  privateKeyHex: string,
): Promise<SignedVoucher> {
  const privBytes = hexToBytes(privateKeyHex);
  if (privBytes.length !== 32) {
    throw new Error(`privateKeyHex must be 32 bytes, got ${privBytes.length}`);
  }
  const payload = encodeVoucherPayload(input);
  const sig = await ed.signAsync(payload, privBytes);

  return {
    domainId: bytesToHex(hexToBytes(input.domainId)),
    vaultId: BigInt(input.vaultId).toString(),
    cumulativeAmount: BigInt(input.cumulativeAmount).toString(),
    nonce: BigInt(input.nonce).toString(),
    expiresAt: BigInt(input.expiresAt ?? 0).toString(),
    signature: bytesToHex(sig),
  };
}

export async function verifyVoucher(
  voucher: SignedVoucher,
  publicKeyHex: string,
): Promise<boolean> {
  try {
    const pubBytes = hexToBytes(publicKeyHex);
    const sigBytes = hexToBytes(voucher.signature);
    if (pubBytes.length !== 32 || sigBytes.length !== 64) {
      return false;
    }
    const payload = encodeVoucherPayload({
      domainId: voucher.domainId,
      vaultId: BigInt(voucher.vaultId),
      cumulativeAmount: BigInt(voucher.cumulativeAmount),
      nonce: BigInt(voucher.nonce),
      expiresAt: BigInt(voucher.expiresAt),
    });
    return await ed.verifyAsync(sigBytes, payload, pubBytes);
  } catch {
    return false;
  }
}
