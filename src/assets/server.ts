/**
 * Servidor local de la interfaz de activos. SOLO escucha en 127.0.0.1.
 * La firma ocurre en el backend (ord + bitcoind locales); el navegador jamás
 * ve claves. Toda operación mutante verifica primero que la red real sea regtest.
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import { dirname, join, extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomInt } from 'node:crypto';
import { DEMO, FEE_RATE } from './config.ts';
import { ensureEnvironment, environmentStatus, stopEnvironment, syncReport } from './env.ts';
import { journalRun, operationKey } from './journal.ts';
import {
  etchRune, sendRunes, txConfirmations, txFeeSats, walletRuneBalances,
  walletReceive, walletCreate,
} from './runes.ts';
import { mine } from './rpc.ts';
import { toolsStatus } from './tools.ts';

const UI_DIR = join(dirname(fileURLToPath(import.meta.url)), 'ui');
const PORT = Number(process.env.QS_ASSETS_UI_PORT ?? 8790);

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
};

function json(res: ServerResponse, status: number, body: unknown): void {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  res.end(data);
}

async function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > 64 * 1024) throw new Error('Cuerpo demasiado grande');
    chunks.push(chunk as Buffer);
  }
  if (!chunks.length) return {};
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
}

export function runeNameOk(name: unknown): name is string {
  return typeof name === 'string' && /^[A-Z]{1,32}$/.test(name);
}

export function positiveAmount(v: unknown): bigint | null {
  if (typeof v !== 'string' && typeof v !== 'number') return null;
  try {
    const n = BigInt(v);
    return n > 0n ? n : null;
  } catch {
    return null;
  }
}

function freshRuneName(): string {
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  let suffix = '';
  for (let i = 0; i < 10; i++) suffix += letters[randomInt(26)];
  return `DEMO${suffix}`;
}

interface Route {
  method: string;
  path: string;
  handler: (req: IncomingMessage, res: ServerResponse) => Promise<void>;
}

const routes: Route[] = [
  {
    method: 'GET',
    path: '/api/estado',
    handler: async (_req, res) => {
      const status = await environmentStatus();
      const tools = await toolsStatus();
      const saldos: Record<string, Record<string, string>> = {};
      if (status.bitcoin === 'running') {
        for (const p of ['ana', 'bruno'] as const) {
          try {
            const balances = await walletRuneBalances(p);
            saldos[p] = Object.fromEntries([...balances].map(([k, v]) => [k, String(v)]));
          } catch { /* cartera aún no creada */ }
        }
      }
      json(res, 200, {
        entorno: status,
        binarios: tools,
        comision: `${FEE_RATE} sat/vB (tarifa fija de la demo)`,
        saldos,
        btcNativo: 'BTC es la moneda nativa; estos saldos son activos Runes sobre Bitcoin.',
      });
    },
  },
  {
    method: 'POST',
    path: '/api/emitir',
    handler: async (req, res) => {
      const body = await readBody(req);
      const supply = positiveAmount(body.supply ?? DEMO.supply);
      if (!supply) throw new Error('suministro debe ser un entero positivo');
      const divisibility = 0; // esta herramienta emite activos sin decimales
      await ensureEnvironment();
      await walletCreate('ana');
      const runeName = freshRuneName();
      const result = await journalRun('etch', operationKey('etch', { rune: runeName, supply }), () =>
        etchRune('ana', { name: runeName, supply, divisibility, symbol: 'Q' }),
      );
      json(res, 200, {
        rune: result.result.rune,
        txids: result.result.txids,
        repetida: result.cached,
        estado: 'emitido',
        nota: 'Confírmalo con "Verificar" cuando el índice de Ana refleje el suministro.',
      });
    },
  },
  {
    method: 'POST',
    path: '/api/enviar/preparar',
    handler: async (req, res) => {
      const body = await readBody(req);
      const { rune, amount, address } = body as { rune?: string; amount?: unknown; address?: string };
      if (!runeNameOk(rune)) throw new Error('activo no válido');
      const cant = positiveAmount(amount);
      if (!cant) throw new Error('cantidad debe ser un entero positivo');
      if (typeof address !== 'string' || address.length < 8) throw new Error('destino no válido');
      await ensureEnvironment();
      const balances = await walletRuneBalances('ana');
      const disponible = balances.get(rune);
      json(res, 200, {
        red: 'regtest (verificada contra el nodo antes de firmar)',
        activo: rune,
        cantidad: String(cant),
        destino: address,
        comision: `${FEE_RATE} sat/vB (se muestra el valor real en sats al confirmar)`,
        disponible: disponible === undefined ? null : String(disponible),
        suficiente: disponible !== undefined && disponible >= cant,
      });
    },
  },
  {
    method: 'POST',
    path: '/api/enviar',
    handler: async (req, res) => {
      const body = await readBody(req);
      const { rune, amount, address } = body as { rune?: string; amount?: unknown; address?: string };
      if (!runeNameOk(rune)) throw new Error('activo no válido');
      const cant = positiveAmount(amount);
      if (!cant) throw new Error('cantidad debe ser un entero positivo');
      if (typeof address !== 'string' || address.length < 8) throw new Error('destino no válido');
      await ensureEnvironment();
      // el diario impide que un doble clic o un reintento dupliquen el envío
      const result = await journalRun(
        'send',
        operationKey('send', { rune, amount: cant, to: address }),
        () => sendRunes('ana', rune, cant, address),
      );
      if (result.cached) {
        json(res, 200, { txid: result.result, repetida: true, estado: 'ya estaba registrado (no se repite)' });
        return;
      }
      const txid = result.result;
      await mine(1, await walletReceive('ana'));
      const confirmations = await txConfirmations(txid);
      const feeSats = await txFeeSats(txid);
      json(res, 200, {
        txid,
        repetida: false,
        estado: confirmations > 0 ? 'confirmado en Bitcoin' : 'enviado (sin confirmar aún)',
        confirmaciones: confirmations,
        comisionSats: String(feeSats),
      });
    },
  },
  {
    method: 'GET',
    path: '/api/verificar',
    handler: async (req, res) => {
      const url = new URL(req.url!, 'http://127.0.0.1');
      const rune = url.searchParams.get('rune');
      if (!runeNameOk(rune)) throw new Error('parámetro rune requerido');
      // No se informa ningún saldo si algún nodo o índice va por detrás:
      // "todavía no lo sé" nunca se muestra como cero ni como "no lo tiene".
      const sync = await syncReport();
      if (sync.problem) {
        json(res, 200, { estado: sync.ana === null || sync.bruno === null ? 'sin-nodo' : 'indice-retrasado', detalle: sync.problem, alturas: sync });
        return;
      }
      try {
        // saldos según el índice INDEPENDIENTE de cada participante
        const [ana, bruno] = await Promise.all([walletRuneBalances('ana'), walletRuneBalances('bruno')]);
        json(res, 200, {
          estado: 'ok',
          ana: ana.has(rune) ? String(ana.get(rune)) : null,
          bruno: bruno.has(rune) ? String(bruno.get(rune)) : null,
          fuenteAna: 'índice ord de Ana (puerto 8788)',
          fuenteBruno: 'índice ord de Bruno sobre SU propio nodo bitcoind (puertos 8789 / 18453)',
          altura: sync.bruno,
        });
      } catch (e) {
        json(res, 200, {
          estado: 'indice-retrasado',
          detalle: `El índice aún no responde: ${(e as Error).message}. Vuelve a intentar en unos segundos.`,
        });
      }
    },
  },
  {
    method: 'GET',
    path: '/api/direccion',
    handler: async (req, res) => {
      const url = new URL(req.url!, 'http://127.0.0.1');
      const p = url.searchParams.get('participante') === 'bruno' ? 'bruno' : 'ana';
      await ensureEnvironment();
      await walletCreate(p);
      json(res, 200, { address: await walletReceive(p), participante: p });
    },
  },
  {
    method: 'POST',
    path: '/api/parar',
    handler: async (_req, res) => {
      const acciones = await stopEnvironment();
      json(res, 200, { acciones });
    },
  },
];

const ALLOWED_HOSTS = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`]);
const ALLOWED_ORIGINS = new Set([`http://127.0.0.1:${PORT}`, `http://localhost:${PORT}`]);

/**
 * Defensa contra CSRF y DNS rebinding: una web cualquiera abierta en el
 * navegador no debe poder emitir, enviar ni parar nada en este backend.
 *  - Host debe ser 127.0.0.1/localhost en nuestro puerto (anti DNS rebinding).
 *  - Peticiones que cambian estado: Origin propio obligatorio y cuerpo JSON
 *    (fuerza preflight CORS, que este servidor nunca autoriza).
 */
export function requestAllowed(method: string, headers: Record<string, string | string[] | undefined>): string | null {
  if (!ALLOWED_HOSTS.has(String(headers.host ?? ''))) return 'Host no permitido';
  if (method === 'GET' || method === 'HEAD') return null;
  if (!ALLOWED_ORIGINS.has(String(headers.origin ?? ''))) return 'Origen no permitido';
  if (!String(headers['content-type'] ?? '').toLowerCase().startsWith('application/json')) return 'Se requiere Content-Type: application/json';
  return null;
}

export async function startUi(): Promise<void> {
  const server = createServer(async (req, res) => {
    try {
      const denied = requestAllowed(req.method ?? 'GET', req.headers);
      if (denied) return void json(res, 403, { error: denied });
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      const route = routes.find((r) => r.method === req.method && r.path === url.pathname);
      if (route) return void (await route.handler(req, res));

      if (req.method === 'GET' && !url.pathname.includes('..')) {
        const file = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
        try {
          const full = resolve(UI_DIR, file);
          if (!full.startsWith(resolve(UI_DIR) + sep)) throw new Error('fuera de la carpeta de la interfaz');
          const body = await readFile(full);
          res.writeHead(200, {
            'content-type': MIME[extname(file)] ?? 'application/octet-stream',
            'cache-control': 'no-store',
            'content-security-policy': "default-src 'self'; script-src 'self'; style-src 'self'",
            'x-content-type-options': 'nosniff',
          });
          res.end(body);
          return;
        } catch { /* cae al 404 */ }
      }
      json(res, 404, { error: 'no encontrado' });
    } catch (e) {
      json(res, 400, { error: (e as Error).message });
    }
  });

  await new Promise<void>((resolve) => server.listen(PORT, '127.0.0.1', resolve));
  console.log(`Interfaz de activos: ${'http://127.0.0.1:' + PORT}`);
  console.log('Solo accesible desde este equipo. La firma ocurre en el backend local (regtest).');
  console.log('Para detener: Ctrl-C (los demonios siguen; npm run activos:parar los detiene).');
}
