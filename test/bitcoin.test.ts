import { test } from 'node:test';
import assert from 'node:assert/strict';
import { secp256k1 } from '@noble/curves/secp256k1.js';
import { decodeAddress, addressesForPubkey, encodeSegwit } from '../src/bitcoin/address.ts';
import { verifyMessage, signMessage } from '../src/bitcoin/message.ts';

test('decodifica tipos de dirección conocidos', () => {
  assert.equal(decodeAddress('1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa').type, 'p2pkh'); // génesis
  assert.equal(decodeAddress('bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq').type, 'p2wpkh');
  // BIP-86, primera dirección del vector de prueba
  assert.equal(decodeAddress('bc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr').type, 'p2tr');
  assert.equal(decodeAddress(encodeSegwit(0, new Uint8Array(20), 'testnet')).network, 'testnet');
});

test('rechaza checksums y codificaciones incorrectas', () => {
  assert.throws(() => decodeAddress('1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNb'));
  assert.throws(() => decodeAddress('bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdr'));
  assert.throws(() => decodeAddress('bc1Qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq'));
  assert.throws(() => decodeAddress(''));
});

// Vector público de bitcoinjs-message (clave de ejemplo, sin fondos)
const MSG = 'This is an example of a signed message.';
test('BIP-137: vectores conocidos (comprimida y no comprimida)', () => {
  assert.equal(verifyMessage('1F3sAm6ZtwLAUnj7d38pGFxtP3RVEvtsbV', MSG,
    'H9L5yLFjti0QTHhPyFrZCT1V/MMnBtXKmoiKDZ78NDBjERki6ZTQZdSMCtkgoNmp17By9ItJr8o7ChX0XxY91nk=').valid, true);
  assert.equal(verifyMessage('1HZwkjkeaoZfTSaJxDw6aKkxp45agDiEzN', MSG,
    'G9L5yLFjti0QTHhPyFrZCT1V/MMnBtXKmoiKDZ78NDBjERki6ZTQZdSMCtkgoNmp17By9ItJr8o7ChX0XxY91nk=').valid, true);
});

test('BIP-137: ida y vuelta en todos los tipos y ataques de manipulación', () => {
  const sk = secp256k1.utils.randomSecretKey();
  const pub = secp256k1.getPublicKey(sk, true);
  const addrs = addressesForPubkey(pub);
  const cases = [['p2pkh', addrs.p2pkh], ['p2wpkh', addrs.p2wpkh!], ['p2sh-p2wpkh', addrs.p2shP2wpkh!]] as const;
  for (const [kind, addr] of cases) {
    const sig = signMessage(sk, 'hola', kind);
    assert.equal(verifyMessage(addr, 'hola', sig).valid, true, kind);
    assert.equal(verifyMessage(addr, 'hola!', sig).valid, false, `${kind} mensaje alterado`);
    assert.equal(verifyMessage('1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa', 'hola', sig).valid, false, `${kind} otra dirección`);
  }
  // una firma P2PKH no debe validar para la dirección P2WPKH (cabecera ≠ tipo)
  assert.equal(verifyMessage(addrs.p2wpkh!, 'hola', signMessage(sk, 'hola', 'p2pkh')).valid, false);
  assert.equal(verifyMessage(addrs.p2pkh, 'hola', 'no-es-base64!!').valid, false);
});
