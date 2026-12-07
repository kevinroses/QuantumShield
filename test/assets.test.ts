/**
 * Pruebas unitarias del módulo de activos (Runes en regtest).
 *
 * ATENCIÓN: las pruebas de red equivocada usan un STUB HTTP que imita a
 * bitcoind (mock identificado, no cuenta como prueba de integración).
 * Las pruebas de integración reales están en assets.integration.test.ts.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer, type Server } from 'node:http';

// journal y validadores son módulos puros respecto a sus parámetros
import { journalRun, journalStatus, operationKey, UncertainResultError } from '../src/assets/journal.ts';
import { runeNameOk, positiveAmount } from '../src/assets/server.ts';
import { btcToSats } from '../src/assets/runes.ts';

// ---------------------------------------------------------------------------
// Diario idempotente
// ---------------------------------------------------------------------------

test('journal: la segunda llamada con la misma clave devuelve el resultado registrado sin re-ejecutar', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'qshield-journal-'));
  const file = join(dir, 'journal.jsonl');
  let ejecuciones = 0;
  const fn = async () => { ejecuciones++; return { txid: 'abc' }; };

  const primera = await journalRun('send', operationKey('send', { rune: 'X', amount: 5n, to: 'dir' }), fn, file);
  const segunda = await journalRun('send', operationKey('send', { rune: 'X', amount: 5n, to: 'dir' }), fn, file);

  assert.equal(ejecuciones, 1, 'la operación real debe ejecutarse una sola vez');
  assert.equal(primera.cached, false);
  assert.equal(segunda.cached, true, 'el reintento debe servirse del diario');
  assert.equal(segunda.result.txid, 'abc');
  await rm(dir, { recursive: true, force: true });
});

test('journal: una operación fallida puede reintentarse (error conocido, sin txid)', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'qshield-journal-'));
  const file = join(dir, 'journal.jsonl');
  const key = operationKey('send', { rune: 'X' });
  let intentos = 0;
  const falla = async () => { intentos++; throw new Error('saldo insuficiente'); };

  await assert.rejects(() => journalRun('send', key, falla, file), /saldo insuficiente/);
  await assert.rejects(() => journalRun('send', key, falla, file), /saldo insuficiente/);
  assert.equal(intentos, 2, 'una operación "failed" debe poder reintentarse');

  // tras el fallo, la misma clave puede terminar bien
  const ok = await journalRun('send', key, async () => 'txid-ok', file);
  assert.equal(ok.result, 'txid-ok');
  await rm(dir, { recursive: true, force: true });
});

test('journal: una operación "pending" (resultado incierto) se rehúsa a reintentar', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'qshield-journal-'));
  const file = join(dir, 'journal.jsonl');
  const key = operationKey('etch', { rune: 'Y' });
  // simula un proceso interrumpido: quedó "pending" sin resultado
  await writeFile(file, JSON.stringify({ key, op: 'etch', status: 'pending', at: '2026-01-01T00:00:00Z' }) + '\n');
  let ejecutado = false;
  await assert.rejects(
    () => journalRun('etch', key, async () => { ejecutado = true; return 1; }, file),
    (e: Error) => e instanceof UncertainResultError,
  );
  assert.equal(ejecutado, false, 'antes de consultar el estado real no se debe reintentar');
  const estado = await journalStatus(key, file);
  assert.equal(estado?.status, 'pending');
  await rm(dir, { recursive: true, force: true });
});

test('journal: claves deterministas — mismos parámetros, misma clave; distintos, distinta', () => {
  const k1 = operationKey('send', { a: 1, b: 'x' });
  const k2 = operationKey('send', { b: 'x', a: 1 }); // el orden no importa
  const k3 = operationKey('send', { a: 2, b: 'x' });
  assert.equal(k1, k2);
  assert.notEqual(k1, k3);
});

// ---------------------------------------------------------------------------
// Cantidades: enteros, sin coma flotante
// ---------------------------------------------------------------------------

test('importes pequeños: String(float) produce notación exponencial; el texto exacto del nodo no', () => {
  // regresión: antes se hacía btcToSats(String(valor)) y 0.0000001 BTC (10 sats) se volvía "1e-7"
  assert.equal(String(0.0000001), '1e-7');
  assert.throws(() => btcToSats(String(0.0000001)));
  const exacto = JSON.parse('{"v":0.00000010}', (_k, v, c?: { source?: string }) => (typeof v === 'number' && c?.source ? c.source : v)) as { v: string };
  assert.equal(btcToSats(exacto.v), 10n);
});

test('btcToSats: conversión exacta por cadenas (sin errores de float)', () => {
  assert.equal(btcToSats('0'), 0n);
  assert.equal(btcToSats('1'), 100000000n);
  assert.equal(btcToSats('0.00000001'), 1n);
  assert.equal(btcToSats('0.5'), 50000000n);
  assert.equal(btcToSats('8800'), 880000000000n);
  assert.equal(btcToSats('0.00012345'), 12345n);
  assert.throws(() => btcToSats('0.123456789'), /8 decimales/);
});

test('positiveAmount: solo enteros positivos', () => {
  assert.equal(positiveAmount(125), 125n);
  assert.equal(positiveAmount('1000'), 1000n);
  assert.equal(positiveAmount(0), null);
  assert.equal(positiveAmount(-5), null);
  assert.equal(positiveAmount('abc'), null);
  assert.equal(positiveAmount(null), null);
});

test('runeNameOk: solo A–Z', () => {
  assert.ok(runeNameOk('DEMOABCDEFGHIJ'));
  assert.ok(!runeNameOk('demo'));
  assert.ok(!runeNameOk('DEMO•RUNE'));
  assert.ok(!runeNameOk(''));
  assert.ok(!runeNameOk(42));
});

// ---------------------------------------------------------------------------
// Guarda de red con STUB bitcoind (mock identificado)
// ---------------------------------------------------------------------------

async function withStubBitcoind(
  chain: string,
  fn: (port: number) => Promise<void>,
): Promise<void> {
  const server: Server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        result: { chain, blocks: 42, headers: 42, bestblockhash: 'x', initialblockdownload: false },
      }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  try {
    await fn(port);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

test('guarda de red [MOCK]: un nodo que reporta mainnet se rechaza antes de operar', async () => {
  await withStubBitcoind('main', async (port) => {
    const dir = await mkdtemp(join(tmpdir(), 'qshield-rpc-'));
    process.env.QS_ASSETS_RPC_URL = `http://127.0.0.1:${port}`;
    process.env.QS_ASSETS_COOKIE_FILE = join(dir, 'cookie');
    await writeFile(join(dir, 'cookie'), '__cookie__:stub');
    // import dinámico: recoge las variables de entorno anuladas
    const { assertRegtest } = await import('../src/assets/rpc.ts');
    await assert.rejects(
      () => assertRegtest(),
      /RED EQUIVOCADA.*main.*regtest/,
    );
    delete process.env.QS_ASSETS_RPC_URL;
    delete process.env.QS_ASSETS_COOKIE_FILE;
    await rm(dir, { recursive: true, force: true });
  });
});

test('guarda de red [MOCK]: un nodo regtest pasa la guarda', async () => {
  await withStubBitcoind('regtest', async (port) => {
    const dir = await mkdtemp(join(tmpdir(), 'qshield-rpc-'));
    process.env.QS_ASSETS_RPC_URL = `http://127.0.0.1:${port}`;
    process.env.QS_ASSETS_COOKIE_FILE = join(dir, 'cookie');
    await writeFile(join(dir, 'cookie'), '__cookie__:stub');
    const { assertRegtest } = await import('../src/assets/rpc.ts');
    const info = await assertRegtest();
    assert.equal(info.blocks, 42);
    delete process.env.QS_ASSETS_RPC_URL;
    delete process.env.QS_ASSETS_COOKIE_FILE;
    await rm(dir, { recursive: true, force: true });
  });
});

test('servidor local: bloquea CSRF y DNS rebinding', async () => {
  const { requestAllowed } = await import('../src/assets/server.ts');
  const ok = { host: '127.0.0.1:8790', origin: 'http://127.0.0.1:8790', 'content-type': 'application/json' };
  assert.equal(requestAllowed('POST', ok), null);
  assert.equal(requestAllowed('GET', { host: 'localhost:8790' }), null);
  assert.match(requestAllowed('GET', { host: 'evil.example:8790' })!, /Host/); // DNS rebinding
  assert.match(requestAllowed('POST', { ...ok, origin: 'https://evil.example' })!, /Origen/);
  assert.match(requestAllowed('POST', { ...ok, origin: undefined })!, /Origen/);
  assert.match(requestAllowed('POST', { ...ok, 'content-type': 'text/plain' })!, /json/i); // petición "simple" sin preflight
});
