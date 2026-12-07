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
import { DATA_DIR, PARTICIPANTS, TOOL_VERSIONS, type Participant } from './config.ts';
import { assertRegtest, cookiePath, getBlockchainInfo, rpcOn, rpcUrl, sleep, waitForNodesInSync } from './rpc.ts';

const run = promisify(execFile);

const LOGS_DIR = join(DATA_DIR, 'logs');
const PIDS_FILE = join(DATA_DIR, 'pids.json');

type Pids = Partial<Record<'bitcoin' | 'bitcoin-bruno' | 'ord-ana' | 'ord-bruno', number>>;
const nodePidKey = (p: Participant): 'bitcoin' | 'bitcoin-bruno' => (p === 'ana' ? 'bitcoin' : 'bitcoin-bruno');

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

/** Argumentos de bitcoind por participante. Todo ligado a 127.0.0.1. */
function nodeArgs(p: Participant): string[] {
  const n = PARTICIPANTS[p].node;
  const common = [
    '-regtest', '-txindex', `-datadir=${n.dir}`, '-fallbackfee=0.0001',
    `-rpcport=${n.rpcPort}`, '-rpcbind=127.0.0.1', '-rpcallowip=127.0.0.1',
    '-dnsseed=0', '-discover=0',
  ];
  if (p === 'ana') return [...common, `-port=${n.p2pPort}`, '-bind=127.0.0.1', '-listen=1'];
  // Bruno: sólo se conecta al nodo de Ana; no escucha conexiones entrantes.
  return [...common, `-connect=127.0.0.1:${PARTICIPANTS.ana.node.p2pPort}`, '-listen=0'];
}

/** Arranca el bitcoind del participante si no está corriendo y verifica que es regtest. */
export async function ensureNode(p: Participant): Promise<{ started: boolean; blocks: number }> {
  let started = false;
  try {
    await getBlockchainInfo(p);
  } catch {
    await mkdir(PARTICIPANTS[p].node.dir, { recursive: true });
    const pids = await readPids();
    const key = nodePidKey(p);
    if (await pidAlive(pids[key])) {
      // proceso huérfano sin RPC accesible: lo paramos antes de relanzar
      await run('taskkill', ['/PID', String(pids[key]), '/T', '/F']).catch(() => {});
    }
    const log = join(LOGS_DIR, p === 'ana' ? 'bitcoind.log' : 'bitcoind-bruno.log');
    const pid = await spawnDetached(TOOL_VERSIONS.bitcoin.exe, nodeArgs(p), log);
    await writePids({ ...(await readPids()), [key]: pid });
    started = true;
    const deadline = Date.now() + 90000;
    for (;;) {
      try { await getBlockchainInfo(p); break; } catch {
        if (Date.now() > deadline) {
          throw new Error(`bitcoind de ${p} arrancó (PID ${pid}) pero no responde por RPC. Mira ${log}`);
        }
        await sleep(500);
      }
    }
  }
  // Guarda de red: SIEMPRE contra el nodo real, no por configuración
  const info = await assertRegtest(p);
  return { started, blocks: info.blocks };
}

/** Compatibilidad: el nodo de Ana. */
export const ensureBitcoin = () => ensureNode('ana');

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
  const info = await getBlockchainInfo(p); // la altura de SU nodo
  const deadline = Date.now() + 120000;
  for (;;) {
    try {
      const res = await fetch(`${await ordServerUrl(p)}/blockheight`, { signal: AbortSignal.timeout(2000) }); // altura, no recuento (/blockcount = altura + 1)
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
        // el índice de cada participante lee SU propio nodo
        `--cookie-file=${cookiePath(p)}`,
        `--bitcoin-rpc-url=${rpcUrl(p)}`,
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
  brunoNodeStarted: boolean;
  ordAnaStarted: boolean;
  ordBrunoStarted: boolean;
  blocks: number;
}> {
  const btc = await ensureNode('ana');
  const brunoNode = await ensureNode('bruno');
  await waitForNodesInSync(120000); // Bruno valida y alcanza la cadena de Ana por P2P
  const ana = await ensureOrdServer('ana');
  const bruno = await ensureOrdServer('bruno');
  const info = await getBlockchainInfo();
  return {
    bitcoinStarted: btc.started,
    brunoNodeStarted: brunoNode.started,
    ordAnaStarted: ana.started,
    ordBrunoStarted: bruno.started,
    blocks: info.blocks,
  };
}

/**
 * Alturas de cada nodo y de cada índice. Sirve para no confundir "todavía no
 * lo sé" con "no tiene saldo": si algo va por detrás, no se informa un saldo.
 */
export async function syncReport(): Promise<{
  ana: number | null; bruno: number | null; ordAna: number | null; ordBruno: number | null; problem: string | null;
}> {
  const height = async (p: Participant) => getBlockchainInfo(p).then((i) => i.blocks).catch(() => null);
  const ordHeight = async (p: Participant) => {
    try {
      const res = await fetch(`${await ordServerUrl(p)}/blockheight`, { signal: AbortSignal.timeout(2000) });
      return res.ok ? Number(await res.text()) : null;
    } catch { return null; }
  };
  const [ana, bruno, ordAna, ordBruno] = await Promise.all([height('ana'), height('bruno'), ordHeight('ana'), ordHeight('bruno')]);
  let problem: string | null = null;
  if (ana === null) problem = 'El nodo de Ana está parado. Arranca el entorno (npm run activos:demo o Emitir) y vuelve a verificar.';
  else if (bruno === null) problem = 'El nodo de Bruno está parado: Bruno no puede verificar nada por su cuenta. Arranca el entorno y vuelve a verificar.';
  else if (bruno < ana) problem = `El nodo de Bruno va ${ana - bruno} bloque(s) por detrás del de Ana. Si no avanza, comprueba la conexión P2P (npm run activos:estado).`;
  else if (ordBruno === null) problem = 'El índice ord de Bruno no responde. Revisa .data/logs/ord-bruno.log o reinicia el entorno.';
  else if (ordBruno < bruno) problem = `El índice de Bruno va ${bruno - ordBruno} bloque(s) por detrás de su nodo. Vuelve a verificar en unos segundos.`;
  else if (ordAna === null || ordAna < ana) problem = 'El índice de Ana todavía no está al día. Vuelve a verificar en unos segundos.';
  return { ana, bruno, ordAna, ordBruno, problem };
}

/** Estado legible del entorno, sin arrancar nada. */
export async function environmentStatus(): Promise<{
  bitcoin: 'running' | 'stopped';
  bitcoinBruno: 'running' | 'stopped';
  brunoBlocks: number | null;
  brunoPeers: number | null;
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
  let brunoBlocks: number | null = null;
  let brunoPeers: number | null = null;
  try {
    brunoBlocks = (await getBlockchainInfo('bruno')).blocks;
    brunoPeers = (await rpcOn<unknown[]>('bruno', 'getpeerinfo')).length;
  } catch { /* nodo de Bruno parado */ }
  return {
    bitcoin: chain ? 'running' : 'stopped',
    bitcoinBruno: brunoBlocks !== null ? 'running' : 'stopped',
    brunoBlocks,
    brunoPeers,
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
  for (const p of ['bruno', 'ana'] as const) {
    try {
      await rpcOn(p, 'stop');
    } catch { continue; /* no estaba corriendo */ }
    // `stop` sólo INICIA el apagado: esperamos a que el proceso termine de verdad
    // para que un arranque inmediato no choque con el bloqueo del datadir.
    const pid = pids[nodePidKey(p)];
    const deadline = Date.now() + 60000;
    for (;;) {
      const rpcDown = await getBlockchainInfo(p).then(() => false, () => true);
      if (rpcDown && !(await pidAlive(pid))) break;
      if (Date.now() > deadline) throw new Error(`bitcoind de ${p} no termina de apagarse (PID ${pid ?? '?'}). Revisa los logs en .data/logs/`);
      await sleep(400);
    }
    if (!pid) await sleep(3000); // proceso no lanzado por nosotros: margen para liberar el bloqueo
    actions.push(`bitcoind de ${p} detenido (datos conservados)`);
  }
  await writePids({});
  return actions;
}
