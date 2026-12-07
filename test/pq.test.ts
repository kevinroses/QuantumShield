import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { deriveKeyPair, entropyToWords, wordsToEntropy, newMasterEntropy, pqSign, pqVerify, PQ_ALGORITHMS } from '../src/pq.ts';

const enc = (s: string) => new TextEncoder().encode(s);

test('24 palabras ↔ entropía y derivación determinista', () => {
  const e = newMasterEntropy();
  const words = entropyToWords(e);
  assert.equal(words.split(' ').length, 24);
  assert.deepEqual(wordsToEntropy(`  ${words.toUpperCase()} `), e);
  assert.deepEqual(deriveKeyPair(e, 'ML-DSA-65').publicKey, deriveKeyPair(wordsToEntropy(words), 'ML-DSA-65').publicKey);
  assert.throws(() => wordsToEntropy(words.replace(/^\w+/, 'zzz')));
});

test('las llaves de cada algoritmo son independientes', () => {
  const e = newMasterEntropy();
  const a = deriveKeyPair(e, 'ML-DSA-65'), b = deriveKeyPair(e, 'SLH-DSA-SHA2-128s');
  assert.notDeepEqual(a.publicKey.subarray(0, 32), b.publicKey.subarray(0, 32));
});

for (const alg of PQ_ALGORITHMS) {
  test(`${alg}: firma, verificación y manipulación`, () => {
    const kp = deriveKeyPair(newMasterEntropy(), alg);
    const sig = pqSign(kp, enc('mensaje'));
    assert.equal(pqVerify(alg, kp.publicKey, enc('mensaje'), sig), true);
    assert.equal(pqVerify(alg, kp.publicKey, enc('mensajE'), sig), false);
    const bad = sig.slice(); bad[10]! ^= 1;
    assert.equal(pqVerify(alg, kp.publicKey, enc('mensaje'), bad), false);
    const other = deriveKeyPair(newMasterEntropy(), alg);
    assert.equal(pqVerify(alg, other.publicKey, enc('mensaje'), sig), false);
    assert.equal(pqVerify('RSA', kp.publicKey, enc('mensaje'), sig), false);
  });
}

test('separación de dominio: la firma no vale fuera de QuantumShield', () => {
  const kp = deriveKeyPair(newMasterEntropy(), 'ML-DSA-65');
  const sig = pqSign(kp, enc('x'));
  assert.equal(ml_dsa65.verify(sig, enc('x'), kp.publicKey), false);
});
