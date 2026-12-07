/**
 * Gestión del entorno local: bitcoind (regtest) + dos servidores ord con
 * índices independientes (Ana y Bruno). Arranque idempotente, parada limpia
 * y guardas: ninguna operación procede si el nodo real no reporta regtest.
 */
import { spawn, execFile } from 'node:child_process';
import { open, mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import {
  BITCOIN_DIR, DATA_DIR, COOKIE_FILE, RPC_URL, PARTICIPANTS, TOOL_VERSIONS,
  type Participant,
} from './config.ts';
import { assertRegtest, getBlockchainInfo, sleep } from './rpc.ts';

const run = promisify(execFile);

const LOGS_DIR = join(DATA_DIR, 'logs');
const PIDS_FILE = join(DATA_DIR, 'pids.json');

type Pids = Partial<Record<'bitcoin' | 'ord-ana' | 'ord-bruno', number>>;

async function readPids(): Promise<Pids> {
  try { return JSON.parse(await readFile(PIDS_FILE, 'utf8')) as Pids; } catch { return {}; }
}
async function writePids(pids: Pids): Promise<void> {
  await mkdir(DATA_DIR, { recursive: true });
  await writeFile(PIDS_FILE, JSON.stringify(pids, null, 2));
}

/** ¿Existe un proceso con ese PID? (tasklist: fiable en Windows) */
async function pidAlive(pid: number | undefined): Promise<boolean> {
  if (!pid || pid <= 0) return false;
  try {
    const { stdout } = await run('tasklist', ['/FI', `PID eq ${pid}`, '/NH']);
    return stdout.includes(String(pid));
  } catch {
    return false;
  }
}

async function spawnDetached(exe: string, args: string[], logFile: string): Promise<number> {
  await mkdir(LOGS_DIR, { recursive: true });
  const out = await open(logFile, 'a');
  try {
    const child = spawn(exe, args, {
      detached: true,
      stdio: ['ignore', out.fd, out.fd],
      windowsHide: true,
    });
    child.unref();
    return child.pid!;
  } finally {
    await out.close(); // el hijo hereda el handle; cerrarlo aquí no lo afecta
  }
}

// ---------------------------------------------------------------------------
// Detección de flags de ord (la CLI cambió de nombres entre versiones)
// ---------------------------------------------------------------------------

export interface OrdFlags {
  httpPort: string;       // flag del subcomando server para el puerto HTTP
  serverUrl: string;      // flag de los comandos wallet para hallar el server
  walletName: string;     // flag para elegir la cartera ('--name' o '--wallet')
}

let ordFlagsCache: OrdFlags | undefined;

export async function ordFlags(): Promise<OrdFlags> {
  if (ordFlagsCache) return ordFlagsCache;
  const exe = TOOL_VERSIONS.ord.exe;
  if (!existsSync(exe)) throw new Error(`ord no está instalado (${exe}). Ejecuta: npm run activos:tools`);
  const [root, server, wallet] = await Promise.all([
    run(exe, ['--help']).catch(() => ({ stdout: '' })),
    run(exe, ['server', '--help']).catch(() => ({ stdout: '' })),
    run(exe, ['wallet', '--help']).catch(() => ({ stdout: '' })),
  ]);
  const walletName = /--name/.test(wallet.stdout) ? '--name' : '--wallet';
  ordFlagsCache = {
    httpPort: /--http-port/.test(server.stdout) ? '--http-port' : /--port/.test(server.stdout) ? '--port' : '--http-port',
    serverUrl: /--server-url/.test(wallet.stdout || root.stdout) ? '--server-url' : '--server-url',
    walletName,
  };
  return ordFlagsCache;
}

// ---------------------------------------------------------------------------
// bitcoind
// ---------------------------------------------------------------------------

/** Arranca bitcoind si no está corriendo y verifica que la red es regtest. */
export async function ensureBitcoin(): Promise<{ started: boolean; blocks: number }> {
  let started = false;
  try {
    await getBlockchainInfo();
  } catch {
    await mkdir(BITCOIN_DIR, { recursive: true });
    const pids = await readPids();
    if (await pidAlive(pids.bitcoin)) {
      // proceso huérfano sin RPC accesible: lo paramos antes de relanzar
      await run('taskkill', ['/PID', String(pids.bitcoin), '/T', '/F']).catch(() => {});
    }
    const pid = await spawnDetached(
      TOOL_VERSIONS.bitcoin.exe,
      ['-regtest', '-txindex', `-datadir=${BITCOIN_DIR}`, '-fallbackfee=0.0001'],
      join(LOGS_DIR, 'bitcoind.log'),
    );
    await writePids({ ...pids, bitcoin: pid });
    started = true;
    // espera a que el RPC responda
    const deadline = Date.now() + 90000;
    for (;;) {
      try { await getBlockchainInfo(); break; } catch {
        if (Date.now() > deadline) {
          throw new Error(`bitcoind arrancó (PID ${pid}) pero no responde por RPC. Mira ${join(LOGS_DIR, 'bitcoind.log')}`);
        }
        await sleep(500);
      }
    }
  }
  // Guarda de red: SIEMPRE contra el nodo real, no por configuración
  const info = await assertRegtest();
  return { started, blocks: info.blocks };
}

// ---------------------------------------------------------------------------
// Servidores ord (uno por participante, índices independientes)
// ---------------------------------------------------------------------------

export async function ordServerUrl(p: Participant): Promise<string> {
  return `http://127.0.0.1:${PARTICIPANTS[p].serverPort}`;
}

async function ordServerAlive(p: Participant): Promise<boolean> {
  try {
    const res = await fetch(`${await ordServerUrl(p)}/`, { signal: AbortSignal.timeout(1500) });
    return res.ok;
  } catch { return false; }
}

/** Espera a que el índice de ord alcance la altura del nodo bitcoind. */
async function waitForOrdSync(p: Participant): Promise<void> {
  const info = await getBlockchainInfo();
  const deadline = Date.now() + 120000;
  for (;;) {
    try {
      const res = await fetch(`${await ordServerUrl(p)}/blockcount`, { signal: AbortSignal.timeout(2000) });
      if (res.ok && Number(await res.text()) >= info.blocks) return;
    } catch { /* endpoint no disponible: seguimos con el sondeo */ }
    if (Date.now() > deadline) {
      throw new Error(`El índice de ord (${p}) no alcanza al nodo. Revisa ${join(LOGS_DIR, `ord-${p}.log`)}`);
    }
    await sleep(1000);
  }
}

export async function ensureOrdServer(p: Participant): Promise<{ started: boolean }> {
  let started = false;
  if (!(await ordServerAlive(p))) {
    const flags = await ordFlags();
    const conf = PARTICIPANTS[p];
    const pid = await spawnDetached(
      TOOL_VERSIONS.ord.exe,
      [
        '--regtest', '--index-runes',
        `--data-dir=${conf.dataDir}`,
        `--cookie-file=${COOKIE_FILE}`,
        `--bitcoin-rpc-url=${RPC_URL}`,
        'server',
        '--address', '127.0.0.1', // nunca exponer el índice fuera de localhost
        flags.httpPort, String(conf.serverPort),
        '--polling-interval', '1s', // mantener el índice al día con el minado rápido de regtest
      ],
      join(LOGS_DIR, `ord-${p}.log`),
    );
    const pids = await readPids();
    await writePids({ ...pids, [`ord-${p}`]: pid });
    const deadline = Date.now() + 120000;
    while (!(await ordServerAlive(p))) {
      if (Date.now() > deadline) {
        throw new Error(`El servidor ord de ${p} no responde en el puerto ${conf.serverPort}. Mira ${join(LOGS_DIR, `ord-${p}.log`)}`);
      }
      await sleep(700);
    }
    started = true;
  }
  // siempre: el índice debe alcanzar al nodo antes de usar la cartera
  await waitForOrdSync(p);
  return { started };
}

/** Entorno completo: bitcoind + ambos servidores ord. Idempotente. */
export async function ensureEnvironment(): Promise<{
  bitcoinStarted: boolean;
  ordAnaStarted: boolean;
  ordBrunoStarted: boolean;
  blocks: number;
}> {
  const btc = await ensureBitcoin();
  const ana = await ensureOrdServer('ana');
  const bruno = await ensureOrdServer('bruno');
  const info = await getBlockchainInfo();
  return {
    bitcoinStarted: btc.started,
    ordAnaStarted: ana.started,
    ordBrunoStarted: bruno.started,
    blocks: info.blocks,
  };
}

/** Estado legible del entorno, sin arrancar nada. */
export async function environmentStatus(): Promise<{
  bitcoin: 'running' | 'stopped';
  chain: string | null;
  ordAna: 'running' | 'stopped';
  ordBruno: 'running' | 'stopped';
  blocks: number | null;
}> {
  let chain: string | null = null;
  let blocks: number | null = null;
  try {
    const info = await getBlockchainInfo();
    chain = info.chain;
    blocks = info.blocks;
  } catch { /* sin nodo */ }
  return {
    bitcoin: chain ? 'running' : 'stopped',
    chain,
    ordAna: (await ordServerAlive('ana')) ? 'running' : 'stopped',
    ordBruno: (await ordServerAlive('bruno')) ? 'running' : 'stopped',
    blocks,
  };
}

/** Parada limpia: bitcoind vía RPC `stop`, servidores ord vía taskkill. */
export async function stopEnvironment(): Promise<string[]> {
  const actions: string[] = [];
  const pids = await readPids();
  for (const key of ['ord-ana', 'ord-bruno'] as const) {
    const pid = pids[key];
    if (await pidAlive(pid)) {
      await run('taskkill', ['/PID', String(pid), '/T', '/F']).catch(() => {});
      actions.push(`ord (${key}) detenido (PID ${pid})`);
    }
  }
  try {
    await getBlockchainInfo();
    const { rpc } = await import('./rpc.ts');
    await rpc('stop');
    actions.push(`bitcoind detenido (RPC stop; ${COOKIE_FILE} se regenerará en el próximo arranque)`);
  } catch { /* no estaba corriendo */ }
  await writePids({});
  return actions;
}
