/**
 * Operaciones Runes sobre carteras ord (que a su vez viven en bitcoind).
 * Cada operación verifica primero, contra el nodo real, que la red es regtest.
 *
 * Cantidades monetarias SIEMPRE como enteros (BigInt): unidades de runa y sats.
 */
import { execFile } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import { dirname, join } from 'node:path';
import {
  PARTICIPANTS, TOOL_VERSIONS, FEE_RATE, DATA_DIR,
  type Participant,
} from './config.ts';
import { assertRegtest, cookiePath, mine, rpc, rpcExact, rpcOn, rpcUrl, sleep, walletRpcExact } from './rpc.ts';
import { ordFlags } from './env.ts';

const run = promisify(execFile);

export class OrdError extends Error {
  stderr: string;
  stdout: string;
  constructor(stderr: string, stdout: string) {
    super(`ord falló: ${stderr.trim() || stdout.trim()}`);
    this.name = 'OrdError';
    this.stderr = stderr;
    this.stdout = stdout;
  }
}

/** Argumentos globales de ord: red regtest + cookie + RPC propios del entorno. */
async function globalArgs(p: Participant): Promise<string[]> {
  const conf = PARTICIPANTS[p];
  return [
    '--regtest', '--index-runes',
    `--data-dir=${conf.dataDir}`,
    // misma URL y cookie que la guarda de red: el nodo comprobado es el nodo que firma
    // el nodo DEL PARTICIPANTE: la guarda comprueba exactamente el nodo con el que ord firma
    `--cookie-file=${cookiePath(p)}`,
    `--bitcoin-rpc-url=${rpcUrl(p)}`,
  ];
}

/** Línea de comandos completa para una operación de cartera del participante p. */
async function walletArgs(p: Participant, args: string[]): Promise<string[]> {
  const flags = await ordFlags();
  const conf = PARTICIPANTS[p];
  return [
    ...(await globalArgs(p)),
    'wallet',
    // --name/--wallet y --server-url son opciones del subcomando wallet
    flags.walletName, conf.wallet,
    `--server-url=http://127.0.0.1:${conf.serverPort}`,
    ...args,
  ];
}

async function ordWallet(p: Participant, args: string[], timeoutMs = 180000): Promise<string> {
  await assertRegtest(p); // su nodo, antes de firmar o mover nada
  for (let attempt = 1; ; attempt++) {
    try {
      const out = await run(TOOL_VERSIONS.ord.exe, await walletArgs(p, args), {
        timeout: timeoutMs,
        windowsHide: true,
        maxBuffer: 16 * 1024 * 1024,
      });
      return out.stdout || '';
    } catch (e) {
      const err = e as { stderr?: string; stdout?: string; message: string };
      // si el índice va por detrás del nodo, esperamos a que alcance y reintentamos
      if (attempt < 6 && /(\d+ )?blocks? behind/i.test(err.stderr ?? err.message)) {
        const { ensureOrdServer } = await import('./env.ts');
        await ensureOrdServer(p);
        continue;
      }
      throw new OrdError(err.stderr ?? err.message, err.stdout ?? '');
    }
  }
}

/** Convierte un importe decimal BTC de bitcoind a sats usando aritmética de cadenas (sin float). */
export function btcToSats(btc: string): bigint {
  const [int, frac = ''] = btc.split('.');
  if (frac.length > 8) throw new Error(`Importe con más de 8 decimales: ${btc}`);
  return BigInt(int || '0') * 100000000n + BigInt((frac + '00000000').slice(0, 8) || '0');
}

// ---------------------------------------------------------------------------
// Carteras
// ---------------------------------------------------------------------------

export async function walletCreate(p: Participant): Promise<void> {
  await assertRegtest(p);
  const out = await run(
    TOOL_VERSIONS.ord.exe,
    await walletArgs(p, ['create']),
    { timeout: 60000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 },
  ).catch(async (e: { stderr?: string; message: string }) => {
    // idempotente: si ya existe, nos aseguramos de que esté CARGADA en bitcoind
    // (tras reiniciar el nodo las wallets existen en disco pero no están cargadas)
    if (/already exists|ya existe/i.test(e.stderr ?? e.message)) {
      await rpcOn(p, 'loadwallet', PARTICIPANTS[p].wallet).catch((err: { code?: number; message: string }) => {
        if (err.code !== -35 && !/already loaded/i.test(err.message)) throw err; // -35: ya cargada
      });
      return { stdout: '' };
    }
    throw new OrdError(e.stderr ?? e.message, '');
  });
  // ojo: la salida contiene la semilla mnemónica de la cartera regtest; NO se
  // registra ni se muestra (es un entorno de prueba, pero por hábito).
  void out;
}

export async function walletReceive(p: Participant): Promise<string> {
  const stdout = await ordWallet(p, ['receive']);
  const json = JSON.parse(stdout) as { address?: string; addresses?: string[] };
  // ord ≥ 0.29 devuelve {"addresses": [...]}; nos quedamos con la última (la más reciente)
  const address = json.address ?? json.addresses?.[json.addresses.length - 1];
  if (!address) throw new Error(`ord no devolvió dirección: ${stdout}`);
  return address;
}

/** Saldo de runas de una cartera, según el índice del participante indicado. */
export async function walletRuneBalances(p: Participant): Promise<Map<string, bigint>> {
  const stdout = await ordWallet(p, ['balance']);
  const json = JSON.parse(stdout) as {
    runes?: Record<string, string | number> | Array<{ rune: string; amount: string | number }>;
  };
  const map = new Map<string, bigint>();
  const runes = json.runes;
  if (Array.isArray(runes)) {
    for (const r of runes) map.set(r.rune, BigInt(r.amount));
  } else if (runes && typeof runes === 'object') {
    for (const [name, amount] of Object.entries(runes)) map.set(name, BigInt(amount));
  }
  return map;
}

/** Firma BIP-322 de un texto con la clave de una dirección de la cartera (ord wallet sign). */
export async function signWithAddress(p: Participant, address: string, text: string): Promise<string> {
  const stdout = await ordWallet(p, ['sign', '--signer', address, '--text', text]);
  const json = JSON.parse(stdout) as { witness?: string };
  if (!json.witness) throw new Error(`ord no devolvió firma: ${stdout}`);
  return json.witness;
}

/** Sats gastables de una cartera, consultado directamente a bitcoind (entero). */
export async function walletSats(p: Participant): Promise<bigint> {
  await assertRegtest(p);
  // importes como texto decimal exacto → sats enteros; nunca coma flotante
  const r = await walletRpcExact<{ mine?: { trusted?: string } }>(p, 'getbalances');
  return btcToSats(r.mine?.trusted ?? '0');
}

// ---------------------------------------------------------------------------
// Grabar (etch) y enviar (send) runas
// ---------------------------------------------------------------------------

export interface EtchResult {
  rune: string;
  txids: string[]; // commit y/o reveal
}

/** Busca cadenas con forma de txid y nombre de runa en la salida de ord. */
function parseOrdJson(stdout: string): Record<string, unknown> {
  const start = stdout.indexOf('{');
  if (start === -1) throw new Error(`ord no devolvió JSON: ${stdout.slice(0, 300)}`);
  return JSON.parse(stdout.slice(start)) as Record<string, unknown>;
}

function collectTxids(value: unknown, acc: string[] = []): string[] {
  if (typeof value === 'string' && /^[0-9a-f]{64}$/.test(value)) acc.push(value);
  else if (Array.isArray(value)) for (const v of value) collectTxids(v, acc);
  else if (value && typeof value === 'object') {
    for (const v of Object.values(value as Record<string, unknown>)) collectTxids(v, acc);
  }
  return acc;
}

/**
 * Graba una runa con `ord wallet batch` (formato YAML con `etching:`).
 * La grabación es commit + reveal: mientras ord espera la confirmación del
 * commit, este bucle mina bloques en regtest para desbloquear la fase reveal.
 * Sin este minado, ord se queda esperando para siempre.
 *
 * El suministro se emite entero como premine (sin mint terms), de modo que
 * supply = premine y el activo queda completo en la cartera del emisor.
 */
export async function etchRune(
  p: Participant,
  opts: { name: string; supply: bigint; divisibility: number; symbol: string },
): Promise<EtchResult> {
  await assertRegtest();
  const minerAddress = await walletReceive(p);
  // ord 0.29 exige al menos una inscripción por batch: la grabación de la runa
  // incluye una inscripción mínima de texto como evidencia del acto de emisión
  const batchDir = join(DATA_DIR, 'batches', opts.name);
  const batchFile = join(batchDir, 'batch.yaml');
  await mkdir(batchDir, { recursive: true });
  const inscriptionFile = join(batchDir, 'inscripcion.txt');
  await writeFile(inscriptionFile,
    `Emisión de prueba del activo ${opts.name} (Runes sobre Bitcoin, regtest)\n`, 'utf8');
  const yamlPath = (s: string) => `"${s.replaceAll('\\', '/')}"`;
  await writeFile(batchFile, [
    `mode: separate-outputs`,
    `inscriptions:`,
    `- file: ${yamlPath(inscriptionFile)}`,
    `etching:`,
    `  rune: ${opts.name}`,
    `  turbo: false`,
    `  divisibility: ${opts.divisibility}`,
    `  premine: ${String(opts.supply)}`,
    `  supply: ${String(opts.supply)}`,
    `  symbol: ${opts.symbol}`,
    ``,
  ].join('\n'), 'utf8');

  const ordPromise = ordWallet(p, [
    'batch',
    '--fee-rate', String(FEE_RATE),
    // Bitcoin Core >= 29 rechaza la importación de la recovery key de ord
    // (ordinals/ord#4335). En regtest, con minado controlado, omitirla es seguro.
    '--no-backup',
    '--batch', batchFile,
  ], 300000);

  // asistente de minado mientras ord ejecuta el flujo commit→reveal
  let mining = true;
  const minerLoop = (async () => {
    while (mining) {
      await sleep(700);
      if (!mining) break;
      try { await mine(1, minerAddress); } catch { /* el nodo podría reiniciarse; ord fallará con su propio error */ }
    }
  })();

  try {
    const stdout = await ordPromise;
    const json = parseOrdJson(stdout);
    const runeName = typeof json.rune === 'string' ? json.rune : (typeof json.etching === 'string' ? json.etching : opts.name);
    const txids = collectTxids(json);
    mining = false;
    await minerLoop;
    // confirma el reveal y activa la runa
    await mine(1, minerAddress);
    return { rune: runeName, txids };
  } catch (e) {
    mining = false;
    await minerLoop;
    throw e;
  }
}

/** Envía `amount` unidades de `rune` a `address`. Devuelve el txid. */
export async function sendRunes(
  p: Participant,
  rune: string,
  amount: bigint,
  address: string,
): Promise<string> {
  const stdout = await ordWallet(p, [
    'send',
    '--fee-rate', String(FEE_RATE),
    address,
    `${amount}:${rune}`,
  ]);
  const json = parseOrdJson(stdout);
  const txid = (typeof json.txid === 'string' && json.txid) || collectTxids(json)[0];
  if (!txid) throw new Error(`ord no devolvió txid: ${stdout.slice(0, 300)}`);
  return txid;
}

/** Espera a que el índice de `p` refleje el saldo esperado de una runa. */
export async function waitForRuneBalance(
  p: Participant,
  rune: string,
  expected: bigint,
  timeoutMs = 90000,
): Promise<bigint> {
  const deadline = Date.now() + timeoutMs;
  for (let i = 0; ; i++) {
    const balances = await walletRuneBalances(p);
    const got = balances.get(rune);
    if (got === expected) return got;
    if (Date.now() > deadline) {
      throw new Error(
        got === undefined
          ? `El índice de ${p} aún no ve la runa ${rune} (timeout).`
          : `El índice de ${p} ve ${got} de ${rune}, esperaba ${expected}.`,
      );
    }
    if (i > 0 && i % 4 === 0) await mine(1, await walletReceive(p)); // desbloquea mempool si hace falta
    await sleep(1000);
  }
}

/** Comisión real de una transacción en sats, sumando prevouts (enteros). */
export async function txFeeSats(txid: string): Promise<bigint> {
  interface Vin { txid: string; vout: string } // rpcExact: enteros como texto
  interface Vout { value: string }
  // rpcExact: los importes llegan como texto decimal exacto (sin pasar por float)
  const tx = await rpcExact<{ vin: Vin[]; vout: Vout[] }>('getrawtransaction', txid, 1);
  let inputSats = 0n;
  for (const vin of tx.vin) {
    const prev = await rpcExact<{ vout: Vout[] }>('getrawtransaction', vin.txid, 1);
    inputSats += btcToSats(prev.vout[Number(vin.vout)]!.value);
  }
  let outputSats = 0n;
  for (const vout of tx.vout) outputSats += btcToSats(vout.value);
  return inputSats - outputSats;
}

/** Confirmaciones de una transacción (0 = sin confirmar). */
export async function txConfirmations(txid: string): Promise<number> {
  const tx = await rpc<{ confirmations?: number }>('getrawtransaction', txid, 1);
  return tx.confirmations ?? 0;
}

/** Registro con destino de la demo, para trazabilidad. */
export const DEMO_LEDGER = join(DATA_DIR, 'demo-ledger.json');
