/**
 * Pruebas de INTEGRACIÓN reales del módulo de activos: bitcoind regtest + dos
 * índices ord + operaciones Runes de verdad. Se omiten (skip) si los binarios
 * no están descargados (npm run activos:tools) — nunca se simulan.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toolsStatus } from '../src/assets/tools.ts';

const tools = await toolsStatus();
const hayEntorno = tools.bitcoin && tools.ord;
const opts = { skip: hayEntorno ? false : 'faltan binarios: ejecuta "npm run activos:tools"' };

test('integración: demo completa 1000 → 125 + 875, verificada por el índice de Bruno', opts, async () => {
  const { runDemo } = await import('../src/assets/demo.ts');
  const report = await runDemo();
  assert.equal(report.chain, 'regtest');
  assert.equal(report.supply, '1000');
  assert.equal(report.brunoBalance, '125', 'Bruno debe ver 125 según SU propio índice');
  assert.equal(report.anaBalance, '875', 'Ana debe conservar 875');
  assert.ok(report.send.confirmations >= 1, 'la transferencia debe estar confirmada en Bitcoin');
  assert.match(report.send.txid, /^[0-9a-f]{64}$/);
  assert.ok(report.etch.txids.length >= 1, 'debe haber evidencia de la grabación');
  assert.ok(Number(report.send.feeSats) > 0, 'la comisión debe ser real y > 0');
  // prueba desde el lado receptor (no reutiliza el índice ni la respuesta de Ana)
  const p = report.receiverProof;
  assert.deepEqual(p.problems, []);
  assert.equal(p.bruno.ownedByBrunoWallet, true, 'la salida con 125 debe ser de la wallet de Bruno');
  assert.equal(p.ana.signatureValid, true, 'Ana debe probar control de la salida con 875 (BIP-322)');
  assert.equal(p.totalUnitsInTx, '1000');
});

test('integración: envío con saldo insuficiente falla con error claro', opts, async () => {
  const { readFile } = await import('node:fs/promises');
  const { runDemo, } = await import('../src/assets/demo.ts');
  // usa la runa del último informe para no grabar otra
  const { sendRunes } = await import('../src/assets/runes.ts');
  let rune: string | undefined, brunoAddress: string | undefined;
  try {
    const last = JSON.parse(await readFile('.data/last-demo.json', 'utf8')) as { rune: string; brunoAddress: string };
    rune = last.rune; brunoAddress = last.brunoAddress;
  } catch { /* sin informe previo */ }
  if (!rune || !brunoAddress) {
    const report = await runDemo();
    rune = report.rune; brunoAddress = report.brunoAddress;
  }
  void runDemo;
  await assert.rejects(
    () => sendRunes('ana', rune!, 999999n, brunoAddress!),
    (e: Error) => {
      assert.match(e.message, /insufficient|saldo|balance/i);
      return true;
    },
    'ord debe rechazar el envío por saldo insuficiente',
  );
});

test('integración: reintentar el mismo envío devuelve el txid registrado sin duplicar', opts, async () => {
  const { readFile } = await import('node:fs/promises');
  const { operationKey, journalRun } = await import('../src/assets/journal.ts');
  const { sendRunes, walletRuneBalances } = await import('../src/assets/runes.ts');
  const last = JSON.parse(await readFile('.data/last-demo.json', 'utf8')) as {
    rune: string; brunoAddress: string;
  };
  const clave = operationKey('send', { rune: last.rune, amount: 125n, to: last.brunoAddress });
  const antes = await walletRuneBalances('bruno');
  // mismo diario y misma clave que usó la demo: debe servirse del registro
  const resultado = await journalRun('send', clave, () => sendRunes('ana', last.rune, 125n, last.brunoAddress));
  assert.equal(resultado.cached, true, 'el reintento debe leer el diario, no volver a enviar');
  const despues = await walletRuneBalances('bruno');
  assert.equal(antes.get(last.rune), despues.get(last.rune), 'el saldo de Bruno no debe cambiar al reintentar');
});

test('integración: una segunda demo no altera los activos de la primera', opts, async () => {
  const { readFile } = await import('node:fs/promises');
  const { runDemo } = await import('../src/assets/demo.ts');
  const { walletRuneBalances } = await import('../src/assets/runes.ts');
  const primera = JSON.parse(await readFile('.data/last-demo.json', 'utf8')) as { rune: string };
  const saldoAntes = (await walletRuneBalances('bruno')).get(primera.rune);

  const segunda = await runDemo();
  assert.notEqual(segunda.rune, primera.rune, 'cada ejecución graba un activo nuevo');
  const saldoDespues = (await walletRuneBalances('bruno')).get(primera.rune);
  assert.equal(saldoAntes, saldoDespues, 'los activos de la primera ejecución quedan intactos');
  assert.equal(saldoDespues, 125n);
});

test('integración: arranque en frío — con todo parado, la demo levanta el entorno y recarga las wallets', opts, async () => {
  // regresión: tras reiniciar bitcoind las wallets existían en disco pero no estaban cargadas
  const { stopEnvironment, environmentStatus } = await import('../src/assets/env.ts');
  await stopEnvironment();
  for (let i = 0; i < 60 && (await environmentStatus()).bitcoin !== 'stopped'; i++) await new Promise((r) => setTimeout(r, 500));
  const { runDemo } = await import('../src/assets/demo.ts');
  const report = await runDemo();
  assert.equal(report.receiverProof.ok, true);
  assert.equal(report.brunoBalance, '125');
});

test('integración: nodo de Bruno aislado → la prueba falla con claridad; al reconectar, se recupera sola', opts, async () => {
  const { runDemo } = await import('../src/assets/demo.ts');
  const { sendRunes, walletReceive } = await import('../src/assets/runes.ts');
  const { proveFromReceiver } = await import('../src/assets/proof.ts');
  const { rpcOn, mine } = await import('../src/assets/rpc.ts');
  const { rune } = await runDemo(); // runa nueva: Ana tiene una única salida con 875
  const brunoAddress = await walletReceive('bruno');
  await rpcOn('bruno', 'setnetworkactive', false); // Bruno deja de ver la red
  try {
    const txid = await sendRunes('ana', rune, 1n, brunoAddress);
    await mine(1, await walletReceive('ana'));
    // el nodo de Bruno no conoce la transacción: no hay forma de que "vea" un saldo inventado
    await assert.rejects(rpcOn('bruno', 'getrawtransaction', txid, true));
    await assert.rejects(proveFromReceiver(rune, txid, 1n, 874n, { syncTimeoutMs: 3000 }), /no alcanza al de Ana/);
    // reconexión: Bruno valida los bloques que le faltaban y la prueba sale bien
    await rpcOn('bruno', 'setnetworkactive', true);
    const proof = await proveFromReceiver(rune, txid, 1n, 874n);
    assert.deepEqual(proof.problems, []);
    assert.equal(proof.ok, true);
  } finally {
    await rpcOn('bruno', 'setnetworkactive', true).catch(() => {});
  }
});
