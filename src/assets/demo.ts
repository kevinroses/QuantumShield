/**
 * Demo de extremo a extremo (solo regtest):
 *
 *   Ana graba un activo de 1.000 unidades (divisibilidad 0),
 *   envía 125 a Bruno, y la verificación se hace desde el índice
 *   INDEPENDIENTE de Bruno: él ve 125, Ana conserva 875.
 *
 * Evidencia: identificador de la runa, txids (grabación y transferencia),
 * confirmaciones y saldos según cada índice. Reutilizable sin borrar nada:
 * cada ejecución graba una runa nueva con nombre único.
 */
import { randomInt } from 'node:crypto';
import { writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { DATA_DIR, DEMO } from './config.ts';
import { ensureEnvironment, environmentStatus } from './env.ts';
import { journalRun, operationKey } from './journal.ts';
import {
  etchRune, sendRunes, txConfirmations, txFeeSats, waitForRuneBalance,
  walletCreate, walletReceive, walletRuneBalances, walletSats,
} from './runes.ts';
import { mine } from './rpc.ts';
import { toolsStatus } from './tools.ts';
import { proveFromReceiver, type ReceiverProof } from './proof.ts';

const C = { red: '\x1b[31m', green: '\x1b[32m', yellow: '\x1b[33m', bold: '\x1b[1m', dim: '\x1b[2m', reset: '\x1b[0m' };
const log = (s = '') => console.log(s);

/** Nombre de runa único por ejecución: 14 letras A–Z (regla de longitud respetada). */
function freshRuneName(): string {
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  let suffix = '';
  for (let i = 0; i < 10; i++) suffix += letters[randomInt(26)];
  return `DEMO${suffix}`;
}

export interface DemoReport {
  at: string;
  chain: 'regtest';
  blocksAtStart: number;
  rune: string;
  supply: string;
  divisibility: number;
  etch: { txids: string[]; cached: boolean };
  send: { txid: string; cached: boolean; feeSats: string; confirmations: number };
  anaBalance: string; // según el índice de Ana
  brunoBalance: string; // según el índice INDEPENDIENTE de Bruno
  brunoAddress: string;
  /** Prueba hecha desde el lado de Bruno: su índice, su wallet y un reto BIP-322 firmado por Ana. */
  receiverProof: ReceiverProof;
}

export async function runDemo(): Promise<DemoReport> {
  // 0) binarios presentes; si no, decimos EXACTAMENTE cómo desbloquear
  const tools = await toolsStatus();
  if (!tools.bitcoin || !tools.ord) {
    throw new Error(
      `Faltan binarios (bitcoin: ${tools.bitcoin}, ord: ${tools.ord}).\n` +
        `Desbloquéalos con: ${C.bold}npm run activos:tools${C.reset}\n` +
        `(descarga verificada por sha256 de Bitcoin Core 29.5 y ord 0.29.1 para Windows)`,
    );
  }

  // 1) entorno: bitcoind regtest + dos índices ord independientes
  const status = await environmentStatus();
  log(`${C.dim}Entorno — nodo Ana: ${status.bitcoin}, nodo Bruno: ${status.bitcoinBruno}, ord Ana: ${status.ordAna}, ord Bruno: ${status.ordBruno}${C.reset}`);
  const env = await ensureEnvironment();
  if (env.bitcoinStarted) log(`${C.green}✓ nodo bitcoind de Ana arrancado (regtest)${C.reset}`);
  if (env.brunoNodeStarted) log(`${C.green}✓ nodo bitcoind de Bruno arrancado (propio, conectado sólo a Ana por P2P)${C.reset}`);
  if (env.ordAnaStarted) log(`${C.green}✓ servidor ord de Ana arrancado (índice independiente)${C.reset}`);
  if (env.ordBrunoStarted) log(`${C.green}✓ servidor ord de Bruno arrancado (índice independiente)${C.reset}`);
  log(`${C.dim}Altura de cadena: ${env.blocks} bloques${C.reset}\n`);

  // 2) carteras (idempotente)
  await walletCreate('ana');
  await walletCreate('bruno');

  // 3) Ana necesita sats maduros para pagar comisiones
  const sats = await walletSats('ana');
  if (sats < DEMO.minSatsForFees) {
    const addr = await walletReceive('ana');
    log(`Ana solo tiene ${sats} sats gastables: minando ${DEMO.coinbaseMaturity} bloques a su dirección…`);
    await mine(DEMO.coinbaseMaturity, addr);
  } else {
    log(`${C.dim}Ana ya tiene sats suficientes (${sats} gastables)${C.reset}`);
  }

  // 4) grabar (etch) el activo — protegido por el diario
  const runeName = freshRuneName();
  log(`\n${C.bold}[1/4] Ana graba el activo ${runeName}${C.reset} (suministro ${DEMO.supply}, divisibilidad ${DEMO.divisibility})`);
  const etch = await journalRun('etch', operationKey('etch', { rune: runeName, supply: DEMO.supply }), () =>
    etchRune('ana', { name: runeName, supply: DEMO.supply, divisibility: DEMO.divisibility, symbol: 'Q' }),
  );
  log(etch.cached
    ? `${C.yellow}(grabación ya registrada, no se repite)${C.reset}`
    : `${C.green}✓ grabado${C.reset} txids: ${etch.result.txids.join(', ')}`);

  // esperar a que el índice de Ana refleje el suministro completo
  await waitForRuneBalance('ana', etch.result.rune, DEMO.supply);
  log(`${C.dim}índice de Ana ve ${DEMO.supply} unidades de ${etch.result.rune}${C.reset}`);

  // 5) enviar 125 a Bruno — protegido por el diario
  const brunoAddress = await walletReceive('bruno');
  log(`\n${C.bold}[2/4] Ana envía ${DEMO.sendAmount} unidades a Bruno${C.reset} (${brunoAddress})`);
  const send = await journalRun(
    'send',
    operationKey('send', { rune: etch.result.rune, amount: DEMO.sendAmount, to: brunoAddress }),
    () => sendRunes('ana', etch.result.rune, DEMO.sendAmount, brunoAddress),
  );
  log(send.cached
    ? `${C.yellow}(envío ya registrado, no se repite)${C.reset}`
    : `${C.green}✓ enviado${C.reset} txid: ${send.result}`);

  // confirmar en Bitcoin
  await mine(1, await walletReceive('ana'));
  const confs = await txConfirmations(send.result);
  const feeSats = await txFeeSats(send.result);
  log(`${C.dim}confirmaciones: ${confs} · comisión Bitcoin real: ${feeSats} sats${C.reset}`);

  // 6) verificación desde el contexto de Bruno (su propio índice, no el de Ana)
  log(`\n${C.bold}[3/4] Verificación en el índice de Bruno${C.reset}`);
  const brunoBalance = await waitForRuneBalance('bruno', etch.result.rune, DEMO.sendAmount);
  log(`${C.green}✓ Bruno controla ${brunoBalance} unidades según SU índice${C.reset}`);

  log(`\n${C.bold}[4/4] Prueba desde el lado de Bruno: él controla ${DEMO.sendAmount} y Ana conserva ${DEMO.supply - DEMO.sendAmount}${C.reset}`);
  const proof = await proveFromReceiver(etch.result.rune, send.result, DEMO.sendAmount, DEMO.supply - DEMO.sendAmount);
  for (const o of proof.outputs)
    log(`${C.dim}  salida ${o.vout}: ${o.runeUnits.padStart(4)} unidades · ${o.sats.padStart(10)} sats · ${o.address ?? '(OP_RETURN: instrucciones del protocolo)'}${o.address && o.spent ? ' · GASTADA' : ''}${C.reset}`);
  log(`${proof.bruno.ownedByBrunoWallet ? `${C.green}✓` : `${C.red}✗`} la salida ${proof.bruno.vout} (${proof.bruno.units} unidades) pertenece a la wallet de Bruno${C.reset}`);
  log(`${proof.ana.signatureValid ? `${C.green}✓` : `${C.red}✗`} Ana firmó el reto aleatorio de Bruno con la dirección de la salida ${proof.ana.vout} (${proof.ana.units} unidades); Bruno verificó la firma BIP-322 sin consultar ningún índice${C.reset}`);
  for (const p of proof.problems) log(`${C.red}✗ ${p}${C.reset}`);
  // El saldo de cartera de Ana según SU índice se informa, pero no es la prueba.
  const anaBalance = (await walletRuneBalances('ana')).get(etch.result.rune);

  // 7) informe de evidencia
  const report: DemoReport = {
    at: new Date().toISOString(),
    chain: 'regtest',
    blocksAtStart: env.blocks,
    rune: etch.result.rune,
    supply: String(DEMO.supply),
    divisibility: DEMO.divisibility,
    etch: { txids: etch.result.txids, cached: etch.cached },
    send: { txid: send.result, cached: send.cached, feeSats: String(feeSats), confirmations: confs },
    anaBalance: String(anaBalance),
    brunoBalance: String(brunoBalance),
    brunoAddress,
    receiverProof: proof,
  };
  await mkdir(DATA_DIR, { recursive: true });
  await writeFile(join(DATA_DIR, 'last-demo.json'), JSON.stringify(report, null, 2) + '\n');

  log(`\n${C.bold}Evidencia${C.reset}`);
  log(`  activo:        ${report.rune} (suministro ${report.supply}, divisibilidad ${report.divisibility})`);
  log(`  red:          regtest (comprobada contra el nodo real antes de cada operación)`);
  log(`  grabación:    ${report.etch.txids.join(', ')}`);
  log(`  transferencia ${report.send.txid} (${report.send.confirmations} confirmaciones, ${report.send.feeSats} sats de comisión)`);
  log(`  Bruno (índice de Bruno): ${report.brunoBalance} unidades`);
  log(`  Ana, probado por Bruno:  ${proof.ana.units} unidades en la salida ${proof.ana.vout} · firma BIP-322 ${proof.ana.signatureValid ? 'válida' : 'INVÁLIDA'}`);
  log(`  Ana (su propio índice):  ${report.anaBalance} unidades (informativo)`);
  log(`\n${C.dim}Informe completo: ${join('.data', 'last-demo.json')}${C.reset}`);
  if (!proof.ok || report.anaBalance !== String(DEMO.supply - DEMO.sendAmount) || report.brunoBalance !== String(DEMO.sendAmount)) {
    throw new Error('La verificación final no coincide con lo esperado (125 / 875).');
  }
  return report;
}
