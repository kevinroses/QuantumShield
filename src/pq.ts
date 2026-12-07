/**
 * Firmas poscuánticas estandarizadas por el NIST:
 *  - ML-DSA-65  (FIPS 204, "Dilithium", retículos)    → rápido, firmas de ~3.3 KB
 *  - SLH-DSA-SHA2-128s (FIPS 205, "SPHINCS+", hashes) → ultra conservador: su
 *    seguridad sólo depende de SHA-256, igual que Bitcoin. Firmas de ~7.8 KB.
 *
 * Las claves se derivan de 32 bytes de entropía respaldados como 24 palabras
 * BIP-39: el usuario guarda una frase, no un archivo de 4 KB.
 */
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { slh_dsa_sha2_128s } from '@noble/post-quantum/slh-dsa.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { utf8ToBytes, randomBytes, bytesToHex, hexToBytes } from '@noble/hashes/utils.js';
import { entropyToMnemonic, mnemonicToEntropy, validateMnemonic } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english.js';

export type PQAlgorithm = 'ML-DSA-65' | 'SLH-DSA-SHA2-128s';
export const PQ_ALGORITHMS: readonly PQAlgorithm[] = ['ML-DSA-65', 'SLH-DSA-SHA2-128s'];

/** Separación de dominio: una firma de QuantumShield nunca es válida en otro protocolo. */
export const CONTEXT = utf8ToBytes('QuantumShield/v1');

const IMPL = {
  'ML-DSA-65': { scheme: ml_dsa65, seedLen: 32 },
  'SLH-DSA-SHA2-128s': { scheme: slh_dsa_sha2_128s, seedLen: 48 },
} as const;

function impl(alg: string) {
  const i = IMPL[alg as PQAlgorithm];
  if (!i) throw new Error(`Algoritmo poscuántico no soportado: ${alg}`);
  return i;
}

export interface PQKeyPair {
  algorithm: PQAlgorithm;
  publicKey: Uint8Array;
  secretKey: Uint8Array;
}

/** Nueva entropía maestra (256 bits del CSPRNG del sistema). */
export const newMasterEntropy = (): Uint8Array => randomBytes(32);

export const entropyToWords = (entropy: Uint8Array): string => entropyToMnemonic(entropy, wordlist);

export function wordsToEntropy(words: string): Uint8Array {
  const normalized = words.trim().toLowerCase().split(/\s+/).join(' ');
  if (!validateMnemonic(normalized, wordlist)) throw new Error('Frase de recuperación inválida');
  const e = mnemonicToEntropy(normalized, wordlist);
  if (e.length !== 32) throw new Error('Se requieren 24 palabras (256 bits)');
  return e;
}

/** Derivación determinista e independiente por algoritmo (HKDF-SHA256). */
export function deriveKeyPair(entropy: Uint8Array, algorithm: PQAlgorithm): PQKeyPair {
  if (entropy.length !== 32) throw new Error('La entropía maestra debe tener 32 bytes');
  const { scheme, seedLen } = impl(algorithm);
  const seed = hkdf(sha256, entropy, utf8ToBytes('QuantumShield/v1/keygen'), utf8ToBytes(algorithm), seedLen);
  const { publicKey, secretKey } = scheme.keygen(seed);
  return { algorithm, publicKey, secretKey };
}

export function pqSign(kp: PQKeyPair, message: Uint8Array): Uint8Array {
  return impl(kp.algorithm).scheme.sign(message, kp.secretKey, { context: CONTEXT });
}

export function pqVerify(algorithm: string, publicKey: Uint8Array, message: Uint8Array, signature: Uint8Array): boolean {
  try {
    return impl(algorithm).scheme.verify(signature, message, publicKey, { context: CONTEXT });
  } catch {
    return false;
  }
}

/** Huella corta y legible de una clave pública poscuántica. */
export const fingerprint = (publicKey: Uint8Array): string => bytesToHex(sha256(publicKey));

export { bytesToHex, hexToBytes };
