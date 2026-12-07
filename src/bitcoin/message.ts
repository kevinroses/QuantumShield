/**
 * Verificación de "Signed Message" de Bitcoin (formato BIP-137, compatible con
 * Bitcoin Core, Electrum, Sparrow, Trezor, Ledger, Coldcard).
 *
 * Sirve para demostrar control de una dirección SIN mover fondos y SIN
 * exponer la clave privada. Las direcciones Taproot requieren BIP-322 (pendiente).
 */
import { secp256k1 } from '@noble/curves/secp256k1.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { utf8ToBytes, concatBytes } from '@noble/hashes/utils.js';
import { base64 } from '@scure/base';
import { addressesForPubkey, decodeAddress, type Network } from './address.ts';

const PREFIX = utf8ToBytes('\x18Bitcoin Signed Message:\n');

function varint(n: number): Uint8Array {
  if (n < 0xfd) return Uint8Array.of(n);
  if (n <= 0xffff) return Uint8Array.of(0xfd, n & 0xff, n >> 8);
  if (n <= 0xffffffff) return Uint8Array.of(0xfe, n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, n >>> 24);
  throw new RangeError('Mensaje demasiado largo');
}

export function messageHash(message: string): Uint8Array {
  const m = utf8ToBytes(message);
  return sha256(sha256(concatBytes(PREFIX, varint(m.length), m)));
}

export type SigKind = 'p2pkh-uncompressed' | 'p2pkh' | 'p2sh-p2wpkh' | 'p2wpkh';

function headerKind(h: number): { kind: SigKind; recovery: number } {
  if (h >= 27 && h <= 30) return { kind: 'p2pkh-uncompressed', recovery: h - 27 };
  if (h >= 31 && h <= 34) return { kind: 'p2pkh', recovery: h - 31 };
  if (h >= 35 && h <= 38) return { kind: 'p2sh-p2wpkh', recovery: h - 35 };
  if (h >= 39 && h <= 42) return { kind: 'p2wpkh', recovery: h - 39 };
  throw new Error('Cabecera de firma inválida');
}

export interface MessageVerification {
  valid: boolean;
  /** Clave pública recuperada (hex). Si es válida, YA está expuesta al firmar. */
  pubkey?: string;
  reason?: string;
}

/**
 * Verifica una firma BIP-137. Es estricta: la dirección derivada de la clave
 * recuperada debe ser exactamente la dirección indicada. Para P2PKH, igual
 * que Electrum, acepta también cabeceras segwit si la clave coincide.
 */
export function verifyMessage(address: string, message: string, signatureB64: string): MessageVerification {
  let sig: Uint8Array;
  try {
    sig = base64.decode(signatureB64.trim());
  } catch {
    return { valid: false, reason: 'La firma no es base64 válido' };
  }
  if (sig.length !== 65) return { valid: false, reason: 'La firma debe tener 65 bytes' };

  let decoded;
  try {
    decoded = decodeAddress(address);
  } catch (e) {
    return { valid: false, reason: (e as Error).message };
  }

  let kind: SigKind, recovery: number;
  try {
    ({ kind, recovery } = headerKind(sig[0]!));
  } catch (e) {
    return { valid: false, reason: (e as Error).message };
  }

  let point;
  try {
    const recovered = Uint8Array.of(recovery, ...sig.subarray(1));
    const pub = secp256k1.recoverPublicKey(recovered, messageHash(message), { prehash: false });
    point = secp256k1.Point.fromBytes(pub);
  } catch {
    return { valid: false, reason: 'No se pudo recuperar la clave pública' };
  }

  const pubkey = point.toBytes(kind !== 'p2pkh-uncompressed');
  const net: Network = decoded.network;
  const derived = addressesForPubkey(pubkey, net);
  const candidates =
    kind === 'p2pkh-uncompressed' || kind === 'p2pkh' ? [derived.p2pkh]
    : kind === 'p2sh-p2wpkh' ? [derived.p2shP2wpkh]
    : [derived.p2wpkh];
  const target = decoded.type === 'p2wpkh' ? address.trim().toLowerCase() : address.trim();
  const ok = candidates.includes(target);
  const hex = Array.from(pubkey, (b) => b.toString(16).padStart(2, '0')).join('');
  return ok ? { valid: true, pubkey: hex } : { valid: false, reason: 'La firma no corresponde a esta dirección' };
}

/** Firma BIP-137 (sólo para pruebas y herramientas locales; nunca en un servidor). */
export function signMessage(privateKey: Uint8Array, message: string, kind: SigKind = 'p2wpkh'): string {
  const rec = secp256k1.sign(messageHash(message), privateKey, { prehash: false, format: 'recovered' });
  const base = { 'p2pkh-uncompressed': 27, p2pkh: 31, 'p2sh-p2wpkh': 35, p2wpkh: 39 }[kind];
  return base64.encode(Uint8Array.of(base + rec[0]!, ...rec.subarray(1)));
}
