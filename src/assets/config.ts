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

/** bitcoind en regtest: RPC estándar 18443, cookie en el datadir propio. */
export const RPC_PORT = 18443;
export const RPC_URL = `http://127.0.0.1:${RPC_PORT}`;
export const COOKIE_FILE = join(BITCOIN_DIR, 'regtest', '.cookie');

/**
 * Dos servidores ord con índices INDEPENDIENTES sobre la misma cadena regtest:
 * Ana (emisora) y Bruno (receptor). La verificación de Bruno no reutiliza el
 * índice ni la respuesta de Ana.
 */
export const PARTICIPANTS = {
  ana: { wallet: 'ana', serverPort: 8788, dataDir: join(DATA_DIR, 'ord-ana') },
  bruno: { wallet: 'bruno', serverPort: 8789, dataDir: join(DATA_DIR, 'ord-bruno') },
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
