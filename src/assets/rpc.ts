/**
 * Cliente JSON-RPC 2.0 mínimo para bitcoind, con autenticación por cookie.
 * Sin dependencias: fetch (Node ≥ 18) + lectura del archivo .cookie.
 *
 * Cada participante tiene SU nodo bitcoind (ver config.ts → PARTICIPANTS[p].node).
 * Todas las funciones aceptan el nodo; por defecto, el de Ana (emisora: firma y mina).
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { EXPECTED_CHAIN, PARTICIPANTS, type Participant } from './config.ts';

export type NodeId = Participant;

/**
 * URL y cookie efectivas de cada nodo: ÚNICA fuente para la guarda de red Y
 * para ord (que firma). Anulaciones para pruebas (sólo nodo de Ana):
 * QS_ASSETS_RPC_URL y QS_ASSETS_COOKIE_FILE; se leen en cada llamada y en
 * producción no se definen.
 */
export const rpcUrl = (node: NodeId = 'ana') =>
  (node === 'ana' ? process.env.QS_ASSETS_RPC_URL : undefined) ?? `http://127.0.0.1:${PARTICIPANTS[node].node.rpcPort}`;
export const cookiePath = (node: NodeId = 'ana') =>
  (node === 'ana' ? process.env.QS_ASSETS_COOKIE_FILE : undefined) ?? join(PARTICIPANTS[node].node.dir, 'regtest', '.cookie');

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

async function readCookie(node: NodeId): Promise<string> {
  try {
    return (await readFile(cookiePath(node), 'utf8')).trim();
  } catch {
    throw new Error(
      `No puedo leer la cookie RPC del nodo de ${node} (${cookiePath(node)}). ¿Está su bitcoind arrancado? (npm run activos:estado)`,
    );
  }
}

let rpcId = 0;

/** RPC al nodo de Ana (por compatibilidad: emisión, minado, firma). */
export async function rpc<T = unknown>(method: string, ...params: unknown[]): Promise<T> {
  return rpcAt<T>('ana', rpcUrl('ana'), method, params);
}

/** RPC al nodo indicado. */
export async function rpcOn<T = unknown>(node: NodeId, method: string, ...params: unknown[]): Promise<T> {
  return rpcAt<T>(node, rpcUrl(node), method, params);
}

/**
 * Igual que rpc(), pero los números JSON llegan como su TEXTO decimal exacto
 * (p. ej. "0.00000273"), nunca como coma flotante. Usar para importes en BTC.
 */
export async function rpcExact<T = unknown>(method: string, ...params: unknown[]): Promise<T> {
  return rpcAt<T>('ana', rpcUrl('ana'), method, params, true);
}

export async function rpcExactOn<T = unknown>(node: NodeId, method: string, ...params: unknown[]): Promise<T> {
  return rpcAt<T>(node, rpcUrl(node), method, params, true);
}

/** RPC a la wallet del participante, en SU propio nodo (/wallet/<nombre>). */
export async function walletRpc<T = unknown>(p: Participant, method: string, ...params: unknown[]): Promise<T> {
  return rpcAt<T>(p, walletUrl(p), method, params);
}

export async function walletRpcExact<T = unknown>(p: Participant, method: string, ...params: unknown[]): Promise<T> {
  return rpcAt<T>(p, walletUrl(p), method, params, true);
}

const walletUrl = (p: Participant) => `${rpcUrl(p).replace(/\/$/, '')}/wallet/${encodeURIComponent(PARTICIPANTS[p].wallet)}`;

async function rpcAt<T>(node: NodeId, url: string, method: string, params: unknown[], exact = false): Promise<T> {
  // la cookie ya tiene la forma "usuario:contraseña" (__cookie__:hash)
  const cookie = await readCookie(node);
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

export const getBlockchainInfo = (node: NodeId = 'ana') => rpcOn<BlockchainInfo>(node, 'getblockchaininfo');

/**
 * Guarda de red: comprueba contra el nodo real que la cadena es regtest.
 * Ninguna operación de firma/envío debe ejecutarse sin pasar por aquí.
 * Devuelve la info de la cadena para reutilizarla (bloques, hash…).
 */
export async function assertRegtest(node: NodeId = 'ana'): Promise<BlockchainInfo> {
  const info = await getBlockchainInfo(node);
  if (info.chain !== EXPECTED_CHAIN) {
    throw new Error(
      `RED EQUIVOCADA: el nodo de ${node} reporta chain=${JSON.stringify(info.chain)}, ` +
        `pero esta herramienta solo opera en ${EXPECTED_CHAIN}. Operación cancelada antes de firmar.`,
    );
  }
  return info;
}

/** Minar bloques a una dirección (regtest), siempre en el nodo de Ana. Entero de bloques. */
export function mine(blocks: number, address: string): Promise<string[]> {
  return rpc<string[]>('generatetoaddress', blocks, address);
}

/**
 * Espera a que el nodo de Bruno tenga la misma cadena que el de Ana
 * (mismo bestblockhash). Bruno valida los bloques él mismo al recibirlos por P2P.
 */
export async function waitForNodesInSync(timeoutMs = 60000): Promise<BlockchainInfo> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const [a, b] = await Promise.all([getBlockchainInfo('ana'), getBlockchainInfo('bruno').catch(() => null)]);
    if (b && b.bestblockhash === a.bestblockhash) return b;
    if (Date.now() > deadline) {
      throw new Error(
        `El nodo de Bruno no alcanza al de Ana (Ana: ${a.blocks} bloques, Bruno: ${b?.blocks ?? 'sin respuesta'}). ` +
          '¿Están conectados por P2P? Revisa: npm run activos:estado',
      );
    }
    await sleep(300);
  }
}

export async function waitForRpc(timeoutMs = 60000, node: NodeId = 'ana'): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      if ((await getBlockchainInfo(node)).chain) return;
    } catch {
      if (Date.now() > deadline) throw new Error(`bitcoind de ${node} no responde por RPC (timeout)`);
      await sleep(400);
    }
  }
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
