/**
 * Decodificación y codificación de direcciones Bitcoin.
 * Sólo primitivas auditadas: @noble/hashes y @scure/base. Nada de criptografía propia.
 */
import { sha256 } from '@noble/hashes/sha2.js';
import { ripemd160 } from '@noble/hashes/legacy.js';
import { bech32, bech32m, createBase58check } from '@scure/base';

export type Network = 'mainnet' | 'testnet' | 'regtest';
export type AddressType = 'p2pkh' | 'p2sh' | 'p2wpkh' | 'p2wsh' | 'p2tr' | 'witness-unknown';

export interface DecodedAddress {
  address: string;
  type: AddressType;
  network: Network;
  /** hash160 (p2pkh/p2sh/p2wpkh), sha256 del script (p2wsh) o clave x-only (p2tr). */
  program: Uint8Array;
  witnessVersion?: number;
}

const b58c = createBase58check(sha256);

const B58_VERSIONS: Record<number, { type: AddressType; network: Network }> = {
  0x00: { type: 'p2pkh', network: 'mainnet' },
  0x05: { type: 'p2sh', network: 'mainnet' },
  0x6f: { type: 'p2pkh', network: 'testnet' },
  0xc4: { type: 'p2sh', network: 'testnet' },
};

const HRP: Record<string, Network> = { bc: 'mainnet', tb: 'testnet', bcrt: 'regtest' };
const HRP_OF: Record<Network, string> = { mainnet: 'bc', testnet: 'tb', regtest: 'bcrt' };

export const hash160 = (data: Uint8Array): Uint8Array => ripemd160(sha256(data));

export class AddressError extends Error {}

export function decodeAddress(input: string): DecodedAddress {
  const address = input.trim();
  if (!address) throw new AddressError('Dirección vacía');

  const lower = address.toLowerCase();
  const sep = lower.lastIndexOf('1');
  const hrp = sep > 0 ? lower.slice(0, sep) : '';
  if (hrp in HRP) {
    if (address !== lower && address !== address.toUpperCase())
      throw new AddressError('Dirección bech32 con mayúsculas y minúsculas mezcladas');
    return decodeSegwit(lower, HRP[hrp]!);
  }

  let raw: Uint8Array;
  try {
    raw = b58c.decode(address);
  } catch {
    throw new AddressError('Dirección inválida (checksum base58 o bech32 incorrecto)');
  }
  const meta = B58_VERSIONS[raw[0]!];
  if (raw.length !== 21 || !meta) throw new AddressError('Versión de dirección base58 desconocida');
  return { address, ...meta, program: raw.slice(1) };
}

function decodeSegwit(address: string, network: Network): DecodedAddress {
  // Probamos bech32 (v0) y bech32m (v1+) según BIP-173 / BIP-350.
  let decoded: { prefix: string; words: number[] } | undefined;
  let isM = false;
  try {
    decoded = bech32.decode(address as `${string}1${string}`, 90);
  } catch {
    try {
      decoded = bech32m.decode(address as `${string}1${string}`, 90);
      isM = true;
    } catch {
      throw new AddressError('Dirección bech32 inválida (checksum incorrecto)');
    }
  }
  const [version, ...rest] = decoded.words;
  if (version === undefined || version > 16) throw new AddressError('Versión de witness inválida');
  if ((version === 0) === isM) throw new AddressError('Codificación incorrecta para la versión de witness (BIP-350)');
  const program = (isM ? bech32m : bech32).fromWords(rest);
  if (program.length < 2 || program.length > 40) throw new AddressError('Longitud de programa witness inválida');

  if (version === 0) {
    if (program.length === 20) return { address, type: 'p2wpkh', network, program, witnessVersion: 0 };
    if (program.length === 32) return { address, type: 'p2wsh', network, program, witnessVersion: 0 };
    throw new AddressError('Programa witness v0 con longitud inválida');
  }
  if (version === 1 && program.length === 32) return { address, type: 'p2tr', network, program, witnessVersion: 1 };
  return { address, type: 'witness-unknown', network, program, witnessVersion: version };
}

export function encodeP2PKH(h160: Uint8Array, network: Network = 'mainnet'): string {
  return b58c.encode(Uint8Array.of(network === 'mainnet' ? 0x00 : 0x6f, ...h160));
}

export function encodeP2SH(scriptHash: Uint8Array, network: Network = 'mainnet'): string {
  return b58c.encode(Uint8Array.of(network === 'mainnet' ? 0x05 : 0xc4, ...scriptHash));
}

export function encodeSegwit(version: number, program: Uint8Array, network: Network = 'mainnet'): string {
  const enc = version === 0 ? bech32 : bech32m;
  return enc.encode(HRP_OF[network], [version, ...enc.toWords(program)]);
}

/** Direcciones derivables de una clave pública secp256k1 comprimida o no. */
export function addressesForPubkey(pubkey: Uint8Array, network: Network = 'mainnet') {
  const h = hash160(pubkey);
  const compressed = pubkey.length === 33;
  return {
    p2pkh: encodeP2PKH(h, network),
    // Las variantes segwit sólo existen para claves comprimidas.
    p2wpkh: compressed ? encodeSegwit(0, h, network) : undefined,
    p2shP2wpkh: compressed ? encodeP2SH(hash160(Uint8Array.of(0x00, 0x14, ...h)), network) : undefined,
  };
}
