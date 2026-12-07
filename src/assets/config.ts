/**
 * Configuración del entorno de activos de prueba (Runes sobre Bitcoin, en regtest).
 *
 * Todo el estado local vive bajo .data/ y los binarios bajo tools/ (ambos ignorados
 * por git). El entorno SOLO opera en regtest: config.ts no expone ninguna opción
 * para elegir otra red.
 */
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

export const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** Única red que este módulo acepta. Comprobado contra el nodo real, no por etiqueta. */
export const EXPECTED_CHAIN = 'regtest';

export const TOOLS_DIR = join(REPO_ROOT, 'tools');
export const DATA_DIR = join(REPO_ROOT, '.data');
export const BITCOIN_DIR = join(DATA_DIR, 'bitcoin');

/** Binarios con versión y sha256 anclados (descarga oficial verificada por tools.ts). */
export const TOOL_VERSIONS = {
  bitcoin: {
    version: '29.5',
    url: 'https://bitcoincore.org/bin/bitcoin-core-29.5/bitcoin-29.5-win64.zip',
    sha256: '814052442b6f688833b71829896c4c5a515a257651e174436b3c0dab3027898d',
    exe: join(TOOLS_DIR, 'bitcoin', 'bin', 'bitcoind.exe'),
  },
  ord: {
    version: '0.29.1',
    url: 'https://github.com/ordinals/ord/releases/download/0.29.1/ord-0.29.1-x86_64-pc-windows-msvc.zip',
    sha256: '57e7498c1f217ee81ac7b16ba1fd09f0f3e52248de7295cfe1fb1aaa8684263b',
    exe: join(TOOLS_DIR, 'ord', 'bin', 'ord.exe'),
  },
} as const;

/** Nodo de Ana en regtest: RPC estándar 18443, cookie en su datadir. */
export const RPC_PORT = 18443;
export const RPC_URL = `http://127.0.0.1:${RPC_PORT}`;
export const COOKIE_FILE = join(BITCOIN_DIR, 'regtest', '.cookie');

/**
 * Cada participante tiene SU PROPIO nodo bitcoind y SU PROPIO índice ord:
 *  - Ana (emisora): nodo que mina y firma; P2P sólo en 127.0.0.1.
 *  - Bruno (receptor): nodo independiente conectado únicamente al de Ana por
 *    P2P. Recibe los bloques y los VALIDA él mismo; su wallet y su índice viven
 *    en su nodo. La verificación de Bruno no reutiliza nada de Ana.
 *
 * El índice de Bruno usa un directorio nuevo (ord-bruno-nodo): el antiguo
 * (ord-bruno, construido sobre el nodo de Ana) se conserva intacto.
 */
export const PARTICIPANTS = {
  ana: {
    wallet: 'ana',
    serverPort: 8788,
    dataDir: join(DATA_DIR, 'ord-ana'),
    node: { dir: BITCOIN_DIR, rpcPort: RPC_PORT, p2pPort: 18444 },
  },
  bruno: {
    wallet: 'bruno',
    serverPort: 8789,
    dataDir: join(DATA_DIR, 'ord-bruno-nodo'),
    node: { dir: join(DATA_DIR, 'bitcoin-bruno'), rpcPort: 18453, p2pPort: 18454 },
  },
} as const;

export type Participant = keyof typeof PARTICIPANTS;

/** Diario de operaciones: registro append-only con estado por operación. */
export const JOURNAL_FILE = join(DATA_DIR, 'journal.jsonl');

/** Comisión fija de la demo, en sats/vB (entero). */
export const FEE_RATE = 1;

/** Parámetros del escenario de la demo. Enteros, sin coma flotante. */
export const DEMO = {
  supply: 1000n, // unidades totales del activo
  sendAmount: 125n, // unidades que Ana envía a Bruno
  divisibility: 0,
  minSatsForFees: 50000n, // sats maduros mínimos antes de minar más bloques
  coinbaseMaturity: 101, // bloques para desbloquear recompensas
} as const;
