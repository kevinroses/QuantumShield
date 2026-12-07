import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classify, type ChainStats } from '../src/exposure.ts';
import { evaluate, summarize, CANARIES } from '../src/canary.ts';
import { stampDigest } from '../src/ots.ts';

const s = (funded: number, spent: number, fundedN = 1, spentN = spent ? 1 : 0): ChainStats =>
  ({ funded_txo_sum: funded, spent_txo_sum: spent, funded_txo_count: fundedN, spent_txo_count: spentN, tx_count: fundedN + spentN });
const P2WPKH = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq';
const P2TR = 'bc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr';

test('escáner: clasificación de riesgo', () => {
  assert.equal(classify(P2WPKH, s(1000, 0)).risk, 'low');
  assert.equal(classify(P2WPKH, s(1000, 500, 2, 1)).risk, 'critical');
  assert.equal(classify(P2WPKH, s(1000, 1000)).risk, 'high');
  assert.equal(classify(P2WPKH, s(0, 0, 0)).risk, 'none');
  assert.equal(classify(P2TR, s(1000, 0)).risk, 'critical');
  assert.equal(classify(P2TR, s(0, 0, 0)).risk, 'none');
  // génesis: clave expuesta por la salida P2PK de 2009 aunque la dirección nunca gastó
  assert.equal(classify('1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa', s(1000, 0)).risk, 'critical');
  // gasto pendiente en mempool también expone la clave
  assert.equal(classify(P2WPKH, s(1000, 0), s(0, 100, 0, 1)).risk, 'critical');
});

test('canario: niveles de alerta', () => {
  const alive = CANARIES.map((c) => evaluate(c, s(1e8, 1000, 2, 1)));
  assert.equal(summarize(alive).alert, 'green');
  const p135 = alive.map((c) => (c.id === 'puzzle-135' ? evaluate(c, s(1e8, 1e8)) : c));
  assert.equal(summarize(p135).alert, 'green'); // caída por fuerza bruta clásica esperable
  const p140 = alive.map((c) => (c.id === 'puzzle-140' ? evaluate(c, s(1e8, 1e8)) : c));
  assert.equal(summarize(p140).alert, 'yellow');
  const p160 = alive.map((c) => (c.id === 'puzzle-160' ? evaluate(c, s(1e8, 1e8)) : c));
  assert.equal(summarize(p160).alert, 'red');
});

test('OpenTimestamps: estructura del archivo .ots', async (t) => {
  const responses = [Uint8Array.of(0xf0, 0x01), Uint8Array.of(0xf0, 0x02)];
  let i = 0;
  t.mock.method(globalThis, 'fetch', async () => new Response(responses[i++]));
  const digest = new Uint8Array(32).fill(7);
  const r = await stampDigest(digest, ['https://x', 'https://y']);
  const magic = '004f70656e54696d657374616d7073000050726f6f6600bf89e2e884e89294';
  const hex = Buffer.from(r.ots).toString('hex');
  assert.equal(hex, magic + '01' + '08' + '07'.repeat(32) + 'ff' + 'f001' + 'f002');
});
