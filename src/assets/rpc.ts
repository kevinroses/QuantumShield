/**
 * Cliente JSON-RPC 2.0 mínimo para bitcoind, con autenticación por cookie.
 * Sin dependencias: fetch (Node ≥ 18) + lectura del archivo .cookie.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { EXPECTED_CHAIN, BITCOIN_DIR, RPC_PORT } from './config.ts';

/**
 * Anulaciones para pruebas: QS_ASSETS_RPC_URL y QS_ASSETS_COOKIE_FILE permiten
 * apuntar el cliente a un nodo (o stub) distinto. Se leen en cada llamada y en
 * producción no se definen.
 */
/** URL y cookie efectivas: ÚNICA fuente para la guarda de red Y para ord (que firma). */
export const rpcUrl = () => process.env.QS_ASSETS_RPC_URL ?? `http://127.0.0.1:${RPC_PORT}`;
export const cookiePath = () => process.env.QS_ASSETS_COOKIE_FILE ?? join(BITCOIN_DIR, 'regtest', '.cookie');

export interface BlockchainInfo {
  chain: string;
  blocks: number;
  headers: number;
  bestblockhash: string;
  initialblockdownload: boolean;
}

export class RpcError extends Error {
  code: number | string | undefined;
  method: string;
  constructor(code: number | string | undefined, method: string, message: string) {
    super(`bitcoind ${method}: ${message} (código ${code ?? '?'})`);
    this.name = 'RpcError';
    this.code = code;
    this.method = method;
  }
}

async function readCookie(): Promise<string> {
  try {
    return (await readFile(cookiePath(), 'utf8')).trim();
  } catch {
    throw new Error(
      `No puedo leer la cookie RPC (${cookiePath()}). ¿Está bitcoind arrancado con este datadir?`,
    );
  }
}

let rpcId = 0;

export async function rpc<T = unknown>(method: string, ...params: unknown[]): Promise<T> {
  return rpcAt<T>(rpcUrl(), method, params);
}

/**
 * Igual que rpc(), pero los números JSON llegan como su TEXTO decimal exacto
 * (p. ej. "0.00000273"), nunca como coma flotante. Usar para importes en BTC.
 */
export async function rpcExact<T = unknown>(method: string, ...params: unknown[]): Promise<T> {
  return rpcAt<T>(rpcUrl(), method, params, true);
}

/** RPC dirigida a una wallet concreta de Bitcoin Core (/wallet/<nombre>). */
export async function walletRpc<T = unknown>(wallet: string, method: string, ...params: unknown[]): Promise<T> {
  return rpcAt<T>(walletUrl(wallet), method, params);
}

export async function walletRpcExact<T = unknown>(wallet: string, method: string, ...params: unknown[]): Promise<T> {
  return rpcAt<T>(walletUrl(wallet), method, params, true);
}

const walletUrl = (wallet: string) => `${rpcUrl().replace(/\/$/, '')}/wallet/${encodeURIComponent(wallet)}`;

async function rpcAt<T>(url: string, method: string, params: unknown[], exact = false): Promise<T> {
  // la cookie ya tiene la forma "usuario:contraseña" (__cookie__:hash)
  const cookie = await readCookie();
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Basic ${Buffer.from(cookie).toString('base64')}`,
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params }),
  });
  const text = await res.text();
  const body = (exact
    ? JSON.parse(text, (_k, v, ctx?: { source?: string }) => (typeof v === 'number' && ctx?.source ? ctx.source : v))
    : JSON.parse(text)) as { result?: T; error?: { code: number; message: string } };
  if (body.error) throw new RpcError(body.error.code, method, body.error.message);
  return body.result as T;
}

export const getBlockchainInfo = () => rpc<BlockchainInfo>('getblockchaininfo');

/**
 * Guarda de red: comprueba contra el nodo real que la cadena es regtest.
 * Ninguna operación de firma/envío debe ejecutarse sin pasar por aquí.
 * Devuelve la info de la cadena para reutilizarla (bloques, hash…).
 */
export async function assertRegtest(): Promise<BlockchainInfo> {
  const info = await getBlockchainInfo();
  if (info.chain !== EXPECTED_CHAIN) {
    throw new Error(
      `RED EQUIVOCADA: el nodo reporta chain=${JSON.stringify(info.chain)}, ` +
        `pero este herramienta solo opera en ${EXPECTED_CHAIN}. Operación cancelada antes de firmar.`,
    );
  }
  return info;
}

/** Minar bloques a una dirección (regtest). Entero de bloques. */
export function mine(blocks: number, address: string): Promise<string[]> {
  return rpc<string[]>('generatetoaddress', blocks, address);
}

export async function waitForRpc(timeoutMs = 60000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      if ((await getBlockchainInfo()).chain) return;
    } catch {
      if (Date.now() > deadline) throw new Error('bitcoind no responde por RPC (timeout)');
      await sleep(400);
    }
  }
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
