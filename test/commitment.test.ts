import { test } from 'node:test';
import assert from 'node:assert/strict';
import { secp256k1 } from '@noble/curves/secp256k1.js';
import { addressesForPubkey } from '../src/bitcoin/address.ts';
import { signMessage } from '../src/bitcoin/message.ts';
import { buildStatement, createCommitment, verifyCommitment, serializeCommitment, commitmentDigest } from '../src/commitment.ts';
import { deriveKeyPair, newMasterEntropy, pqSign, bytesToHex } from '../src/pq.ts';
import { base64 } from '@scure/base';
import { sha256 } from '@noble/hashes/sha2.js';

function setup() {
  const sk = secp256k1.utils.randomSecretKey();
  const address = addressesForPubkey(secp256k1.getPublicKey(sk, true)).p2wpkh!;
  const kp = deriveKeyPair(newMasterEntropy(), 'ML-DSA-65');
  const statement = buildStatement(address, kp, new Date('2026-12-07T12:00:00Z'));
  const c = createCommitment(statement, signMessage(sk, statement, 'p2wpkh'), kp);
  return { sk, address, kp, statement, c };
}

test('compromiso completo válido', () => {
  const { c, address } = setup();
  const r = verifyCommitment(c);
  assert.deepEqual(r.errors, []);
  assert.equal(r.valid, true);
  assert.equal(r.fields!.address, address);
  assert.deepEqual(commitmentDigest(c), sha256(serializeCommitment(c)));
});

test('rechaza firma Bitcoin de otra persona', () => {
  const { statement, kp } = setup();
  assert.throws(() => createCommitment(statement, signMessage(secp256k1.utils.randomSecretKey(), statement), kp));
});

test('rechaza declaración alterada', () => {
  const { c } = setup();
  const r = verifyCommitment({ ...c, statement: c.statement.replace('2026', '2025') });
  assert.equal(r.valid, false);
  assert.ok(r.errors.length >= 2); // falla la firma Bitcoin y la poscuántica
});

test('rechaza sustitución de la llave poscuántica (ataque de quien roba la clave ECDSA)', () => {
  const { c, sk, statement } = setup();
  const attacker = deriveKeyPair(newMasterEntropy(), 'ML-DSA-65');
  // mantiene la declaración y firma Bitcoin originales pero mete su propia llave PQ
  const forged = { ...c, pqPublicKey: bytesToHex(attacker.publicKey), pqSignature: base64.encode(pqSign(attacker, new TextEncoder().encode(statement))) };
  assert.equal(verifyCommitment(forged).valid, false);
  // y una declaración nueva con su llave no tendrá sello de tiempo anterior: eso lo garantiza OTS
  void sk;
});

test('rechaza llave poscuántica que no corresponde', () => {
  const { statement, sk } = setup();
  const other = deriveKeyPair(newMasterEntropy(), 'ML-DSA-65');
  assert.throws(() => createCommitment(statement, signMessage(sk, statement), other), /no coincide/);
});

test('rechaza Taproot (requiere BIP-322)', () => {
  const kp = deriveKeyPair(newMasterEntropy(), 'ML-DSA-65');
  assert.throws(() => buildStatement('bc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr', kp), /BIP-322/);
});
