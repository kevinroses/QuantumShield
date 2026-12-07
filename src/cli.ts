#!/usr/bin/env node
/**
 * qshield — herramientas QuantumShield BTC.
 * Las frases de recuperación se leen por stdin, nunca como argumentos
 * (los argumentos quedan en el historial del shell).
 */
import { readFile, writeFile } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { sha256 } from '@noble/hashes/sha2.js';
import { scanAddress } from './exposure.ts';
import { checkCanaries } from './canary.ts';
import { buildStatement, createCommitment, serializeCommitment, verifyCommitment, type Commitment } from './commitment.ts';
import { deriveKeyPair, entropyToWords, fingerprint, newMasterEntropy, wordsToEntropy, PQ_ALGORITHMS, type PQAlgorithm } from './pq.ts';
import { stampDigest } from './ots.ts';

const C = { red: '\x1b[31m', green: '\x1b[32m', yellow: '\x1b[33m', bold: '\x1b[1m', dim: '\x1b[2m', reset: '\x1b[0m' };
const RISK_COLOR = { critical: C.red, high: C.yellow, low: C.green, none: C.green, unknown: C.dim } as const;

function flag(args: string[], name: string): string | undefined {
  const i = args.indexOf(`--${name}`);
  if (i === -1) return undefined;
  const v = args[i + 1];
  args.splice(i, 2);
  return v;
}

const rl = createInterface({ input: process.stdin, terminal: false });
const lines = rl[Symbol.asyncIterator]();
async function ask(prompt: string): Promise<string> {
  process.stderr.write(prompt);
  const { value, done } = await lines.next();
  if (done) throw new Error('Entrada terminada inesperadamente');
  return value.trim();
}

function algArg(args: string[]): PQAlgorithm {
  const alg = flag(args, 'alg') ?? 'ML-DSA-65';
  if (!PQ_ALGORITHMS.includes(alg as PQAlgorithm)) throw new Error(`--alg debe ser uno de: ${PQ_ALGORITHMS.join(', ')}`);
  return alg as PQAlgorithm;
}

const HELP = `${C.bold}qshield${C.reset} — preparación poscuántica para Bitcoin (sin custodia)

  scan <dirección> [--api URL]      ¿Tu clave pública está expuesta?
  canary [--json] [--api URL]       Estado del Canario Cuántico
  keygen [--alg ALG]                Genera tu llave poscuántica (24 palabras)
  commit <dirección> [--alg ALG]    Crea un Compromiso de Rescate Cuántico
         [--out archivo.json] [--no-stamp] [--created ISO-8601]
  verify <archivo.json>             Verifica un compromiso
  stamp <archivo>                   Sella el hash de un archivo en Bitcoin (OpenTimestamps)

  ALG: ${PQ_ALGORITHMS.join(' | ')} (por defecto ML-DSA-65)`;

async function main(argv: string[]) {
  const [cmd, ...args] = argv;
  switch (cmd) {
    case 'scan': {
      const api = flag(args, 'api');
      if (!args[0]) throw new Error('Uso: qshield scan <dirección>');
      const r = await scanAddress(args[0], api);
      const color = RISK_COLOR[r.risk];
      console.log(`\n${color}${C.bold}■ ${r.title}${C.reset}`);
      console.log(`${C.dim}${r.address} · saldo ${(r.balanceSats / 1e8).toFixed(8)} BTC · riesgo: ${r.risk}${C.reset}\n`);
      console.log(r.explanation);
      for (const a of r.advice) console.log(`  → ${a}`);
      console.log();
      process.exitCode = r.risk === 'critical' ? 2 : 0;
      break;
    }
    case 'canary': {
      const json = args.includes('--json');
      const r = await checkCanaries(flag(args, 'api'));
      if (json) {
        console.log(JSON.stringify(r, null, 2));
        break;
      }
      const color = { green: C.green, yellow: C.yellow, red: C.red }[r.alert];
      console.log(`\n${color}${C.bold}● CANARIO CUÁNTICO: ${r.alert.toUpperCase()}${C.reset}  ${C.dim}${r.checkedAt}${C.reset}\n${r.summary}\n`);
      for (const c of r.canaries) {
        const s = c.state === 'alive' ? `${C.green}vivo  ${C.reset}` : c.state === 'fallen' ? `${C.red}caído ${C.reset}` : `${C.yellow}error ${C.reset}`;
        const bal = c.balanceSats !== undefined ? `${(c.balanceSats / 1e8).toFixed(2).padStart(6)} BTC` : c.error;
        console.log(`  ${s} ${c.id.padEnd(11)} ${String(c.keyBits).padStart(3)} bits  ${bal}  ${C.dim}${c.address}${C.reset}`);
      }
      console.log();
      process.exitCode = r.alert === 'red' ? 2 : 0;
      break;
    }
    case 'keygen': {
      const alg = algArg(args);
      const entropy = newMasterEntropy();
      const kp = deriveKeyPair(entropy, alg);
      console.log(`\n${C.bold}Tu frase de recuperación poscuántica (24 palabras):${C.reset}\n`);
      console.log(`  ${entropyToWords(entropy)}\n`);
      console.log(`${C.yellow}Escríbela en papel. No la guardes en la nube ni la fotografíes.`);
      console.log(`NO es tu semilla de Bitcoin: es una llave nueva e independiente.${C.reset}\n`);
      console.log(`Algoritmo: ${alg}\nHuella de la llave pública: ${fingerprint(kp.publicKey)}\n`);
      break;
    }
    case 'commit': {
      const alg = algArg(args);
      const out = flag(args, 'out');
      const noStamp = args.includes('--no-stamp');
      const createdArg = flag(args, 'created');
      const created = createdArg ? new Date(createdArg) : new Date();
      if (Number.isNaN(created.getTime())) throw new Error('--created debe ser una fecha ISO-8601');
      const address = args.find((a) => !a.startsWith('--'));
      if (!address) throw new Error('Uso: qshield commit <dirección>');
      const kp = deriveKeyPair(wordsToEntropy(await ask('Frase poscuántica (24 palabras): ')), alg);
      const statement = buildStatement(address, kp, created);
      console.error(`\n${C.bold}1) Firma EXACTAMENTE este mensaje con tu billetera Bitcoin${C.reset} (Sparrow, Electrum, Bitcoin Core "signmessage", Trezor, Ledger…), usando la dirección ${address}:\n`);
      console.error(`${C.dim}-----BEGIN MESSAGE-----${C.reset}\n${statement}\n${C.dim}-----END MESSAGE-----${C.reset}\n`);
      const btcSig = await ask('2) Pega la firma (base64): ');
      const commitment = createCommitment(statement, btcSig, kp);
      const file = out ?? `qrc-${address.slice(0, 12)}.json`;
      const bytes = serializeCommitment(commitment);
      await writeFile(file, bytes);
      console.error(`\n${C.green}✓ Compromiso creado y verificado:${C.reset} ${file}`);
      console.error(`${C.yellow}Privado: contiene la clave pública de tu dirección. Guárdalo como un documento valioso.${C.reset}`);
      if (!noStamp) await stamp(file, bytes);
      break;
    }
    case 'verify': {
      if (!args[0]) throw new Error('Uso: qshield verify <archivo.json>');
      const c = JSON.parse(await readFile(args[0], 'utf8')) as Commitment;
      const r = verifyCommitment(c);
      if (r.valid) {
        console.log(`${C.green}${C.bold}✓ Compromiso válido${C.reset}`);
        console.log(`  Dirección:  ${r.fields!.address}\n  Algoritmo:  ${r.fields!.pqAlgorithm}\n  Creado:     ${r.fields!.created} (declarado; la prueba real de fecha es el sello .ots)`);
      } else {
        console.log(`${C.red}${C.bold}✗ Compromiso inválido${C.reset}`);
        for (const e of r.errors) console.log(`  - ${e}`);
        process.exitCode = 1;
      }
      break;
    }
    case 'stamp': {
      if (!args[0]) throw new Error('Uso: qshield stamp <archivo>');
      await stamp(args[0], new Uint8Array(await readFile(args[0])));
      break;
    }
    default:
      console.log(HELP);
  }
}

async function stamp(file: string, bytes: Uint8Array) {
  const r = await stampDigest(sha256(bytes));
  await writeFile(`${file}.ots`, r.ots);
  console.error(`${C.green}✓ Sello OpenTimestamps:${C.reset} ${file}.ots (${r.calendars.length} calendarios)`);
  for (const f of r.failed) console.error(`${C.dim}  calendario sin respuesta: ${f.url} (${f.error})${C.reset}`);
  console.error(`${C.dim}  Queda anclado en Bitcoin en ~1-6 h. Después: ots upgrade ${file}.ots && ots verify ${file}.ots${C.reset}`);
}

main(process.argv.slice(2))
  .catch((e) => {
    console.error(`${C.red}Error:${C.reset} ${(e as Error).message}`);
    process.exitCode = 1;
  })
  .finally(() => rl.close());
