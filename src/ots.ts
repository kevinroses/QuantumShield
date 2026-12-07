/**
 * Sellado de tiempo en la blockchain de Bitcoin vía OpenTimestamps.
 * Sólo se envía un hash SHA-256 de 32 bytes a varios calendarios independientes.
 * El archivo .ots resultante se completa y verifica con el cliente oficial:
 *   ots upgrade archivo.ots && ots verify archivo.ots
 */
import { concatBytes } from '@noble/hashes/utils.js';

export const DEFAULT_CALENDARS = [
  'https://a.pool.opentimestamps.org',
  'https://b.pool.opentimestamps.org',
  'https://a.pool.eternitywall.com',
  'https://ots.btc.catallaxy.com',
];

const HEADER_MAGIC = Uint8Array.of(
  0x00, 0x4f, 0x70, 0x65, 0x6e, 0x54, 0x69, 0x6d, 0x65, 0x73, 0x74, 0x61, 0x6d, 0x70, 0x73, 0x00,
  0x00, 0x50, 0x72, 0x6f, 0x6f, 0x66, 0x00, 0xbf, 0x89, 0xe2, 0xe8, 0x84, 0xe8, 0x92, 0x94,
);
const VERSION = 0x01;
const OP_SHA256 = 0x08;
const FORK = 0xff;

export interface StampResult {
  ots: Uint8Array;
  calendars: string[];
  failed: { url: string; error: string }[];
}

export async function stampDigest(digest: Uint8Array, calendars = DEFAULT_CALENDARS, timeoutMs = 15000): Promise<StampResult> {
  if (digest.length !== 32) throw new Error('El digest debe ser SHA-256 (32 bytes)');
  type Reply = { url: string; body?: Uint8Array; error?: string };
  const results: Reply[] = await Promise.all(
    calendars.map(async (url): Promise<Reply> => {
      try {
        const res = await fetch(`${url}/digest`, {
          method: 'POST',
          headers: { Accept: 'application/vnd.opentimestamps.v1', 'Content-Type': 'application/x-www-form-urlencoded' },
          body: digest as BufferSource,
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const body = new Uint8Array(await res.arrayBuffer());
        if (body.length === 0 || body.length > 10_000) throw new Error('Respuesta inesperada');
        return { url, body };
      } catch (e) {
        return { url, error: (e as Error).message };
      }
    }),
  );
  const ok = results.filter((r): r is { url: string; body: Uint8Array } => r.body !== undefined);
  const failed = results.filter((r): r is { url: string; error: string } => r.error !== undefined);
  if (ok.length === 0) throw new Error('Ningún calendario OpenTimestamps respondió');
  // Varias atestaciones del mismo digest: todas menos la última van precedidas de 0xff.
  const branches = ok.map((r, i) => (i < ok.length - 1 ? concatBytes(Uint8Array.of(FORK), r.body) : r.body));
  return {
    ots: concatBytes(HEADER_MAGIC, Uint8Array.of(VERSION, OP_SHA256), digest, ...branches),
    calendars: ok.map((r) => r.url),
    failed,
  };
}
