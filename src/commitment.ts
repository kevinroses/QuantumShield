/**
 * Compromiso de Rescate Cuántico (QRC, "Quantum Rescue Commitment").
 *
 * Problema: si mañana aparece una computadora cuántica, cualquiera podrá
 * calcular la clave privada de una dirección con la clave pública expuesta.
 * En ese mundo, "tener la clave privada" ya no prueba que los fondos sean tuyos.
 *
 * Solución: HOY, mientras ECDSA sigue siendo seguro, el dueño firma una
 * declaración con su llave de Bitcoin Y con una llave poscuántica, y sella su
 * hash en la blockchain de Bitcoin (OpenTimestamps). El sello prueba que el
 * vínculo dirección ↔ llave poscuántica existía ANTES de la amenaza. Es
 * exactamente la evidencia que proponen los esquemas de rescate tipo
 * "commit-reveal" que se discuten para un soft fork poscuántico de Bitcoin.
 *
 * Sin custodia: nadie toca tus BTC, no hay token, no hay servidor.
 *
 * PRIVACIDAD: la firma de Bitcoin revela tu clave pública. NO publiques el
 * archivo; guárdalo como guardarías tu frase semilla. Lo único que sale de tu
 * equipo es su hash SHA-256 (que no revela nada) hacia OpenTimestamps.
 */
import { sha256 } from '@noble/hashes/sha2.js';
import { utf8ToBytes } from '@noble/hashes/utils.js';
import { base64 } from '@scure/base';
import { decodeAddress } from './bitcoin/address.ts';
import { verifyMessage } from './bitcoin/message.ts';
import { bytesToHex, fingerprint, hexToBytes, pqSign, pqVerify, type PQKeyPair } from './pq.ts';

export const STATEMENT_HEADER = 'QuantumShield Rescue Commitment v1';

export interface CommitmentFields {
  address: string;
  pqAlgorithm: string;
  pqKeyFingerprint: string;
  created: string;
}

export interface Commitment {
  format: 'qshield-qrc/1';
  /** Texto exacto firmado por la billetera Bitcoin y por la llave poscuántica. */
  statement: string;
  /** Firma BIP-137 (base64) hecha con la billetera Bitcoin del usuario. */
  btcSignature: string;
  pqPublicKey: string;
  pqSignature: string;
}

export function buildStatement(address: string, kp: Pick<PQKeyPair, 'algorithm' | 'publicKey'>, created = new Date()): string {
  const a = decodeAddress(address);
  if (a.type !== 'p2pkh' && a.type !== 'p2wpkh' && a.type !== 'p2sh')
    throw new Error('Por ahora sólo direcciones que firman BIP-137 (1…, 3… P2SH-P2WPKH, bc1q… P2WPKH). Taproot requiere BIP-322.');
  return [
    STATEMENT_HEADER,
    `address: ${a.address}`,
    `pq-algorithm: ${kp.algorithm}`,
    `pq-key-sha256: ${fingerprint(kp.publicKey)}`,
    `created: ${created.toISOString().replace(/\.\d{3}Z$/, 'Z')}`,
  ].join('\n');
}

export function parseStatement(statement: string): CommitmentFields {
  const lines = statement.split('\n');
  if (lines.length !== 5 || lines[0] !== STATEMENT_HEADER) throw new Error('Declaración con formato inválido');
  const get = (i: number, key: string) => {
    const prefix = `${key}: `;
    if (!lines[i]!.startsWith(prefix)) throw new Error(`Falta el campo "${key}"`);
    return lines[i]!.slice(prefix.length);
  };
  const fields = {
    address: get(1, 'address'),
    pqAlgorithm: get(2, 'pq-algorithm'),
    pqKeyFingerprint: get(3, 'pq-key-sha256'),
    created: get(4, 'created'),
  };
  if (!/^[0-9a-f]{64}$/.test(fields.pqKeyFingerprint)) throw new Error('Huella de llave inválida');
  if (Number.isNaN(Date.parse(fields.created))) throw new Error('Fecha inválida');
  return fields;
}

/** Paso final: une la firma Bitcoin que el usuario hizo en su billetera con la firma poscuántica. */
export function createCommitment(statement: string, btcSignature: string, kp: PQKeyPair): Commitment {
  const fields = parseStatement(statement);
  if (fields.pqKeyFingerprint !== fingerprint(kp.publicKey) || fields.pqAlgorithm !== kp.algorithm)
    throw new Error('La llave poscuántica no coincide con la declaración');
  const btc = verifyMessage(fields.address, statement, btcSignature);
  if (!btc.valid) throw new Error(`Firma de Bitcoin inválida: ${btc.reason}`);
  return {
    format: 'qshield-qrc/1',
    statement,
    btcSignature: btcSignature.trim(),
    pqPublicKey: bytesToHex(kp.publicKey),
    pqSignature: base64.encode(pqSign(kp, utf8ToBytes(statement))),
  };
}

export interface CommitmentCheck {
  valid: boolean;
  fields?: CommitmentFields;
  btcPubkey?: string;
  errors: string[];
}

export function verifyCommitment(c: Commitment): CommitmentCheck {
  const errors: string[] = [];
  if (c?.format !== 'qshield-qrc/1') return { valid: false, errors: ['Formato desconocido'] };
  let fields: CommitmentFields;
  try {
    fields = parseStatement(c.statement);
  } catch (e) {
    return { valid: false, errors: [(e as Error).message] };
  }
  const btc = verifyMessage(fields.address, c.statement, c.btcSignature);
  if (!btc.valid) errors.push(`Firma Bitcoin: ${btc.reason}`);

  let pub: Uint8Array | undefined, sig: Uint8Array | undefined;
  try {
    pub = hexToBytes(c.pqPublicKey);
    sig = base64.decode(c.pqSignature);
  } catch {
    errors.push('Llave o firma poscuántica mal codificada');
  }
  if (pub && sig) {
    if (fingerprint(pub) !== fields.pqKeyFingerprint) errors.push('La llave poscuántica no coincide con su huella');
    else if (!pqVerify(fields.pqAlgorithm, pub, utf8ToBytes(c.statement), sig)) errors.push('Firma poscuántica inválida');
  }
  return { valid: errors.length === 0, fields, btcPubkey: btc.pubkey, errors };
}

/** Serialización canónica: los bytes exactos del archivo que se sella. */
export const serializeCommitment = (c: Commitment): Uint8Array => utf8ToBytes(JSON.stringify(c, null, 2) + '\n');

export const commitmentDigest = (c: Commitment): Uint8Array => sha256(serializeCommitment(c));
