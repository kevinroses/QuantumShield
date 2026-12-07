# Arquitectura

```
src/
  bitcoin/address.ts   Direcciones (base58check, bech32/bech32m: BIP-173/350)
  bitcoin/message.ts   Firmar/verificar mensajes BIP-137 (recuperación de clave secp256k1)
  pq.ts                ML-DSA-65 / SLH-DSA-SHA2-128s, 24 palabras ↔ entropía, HKDF por algoritmo
  commitment.ts        Compromiso de Rescate Cuántico (formato qshield-qrc/1)
  ots.ts               Sellado OpenTimestamps (sólo se envía un SHA-256)
  exposure.ts          Escáner de riesgo (clasificación pura + consulta Esplora)
  canary.ts            Canario cuántico
  cli.ts               CLI qshield
  assets/              Activos de prueba Runes en regtest (ver ACTIVOS-RUNES.md):
                       bitcoind + dos índices ord independientes, diario idempotente,
                       demo Ana 1000→125+875, API e interfaz locales
web/                   Interfaz estática (esbuild empaqueta src/ para el navegador)
test/                  node:test: vectores externos, ida y vuelta, manipulación
```

Todo el núcleo es la misma biblioteca para la CLI y para la web: una única implementación que auditar.

## Formato `qshield-qrc/1`

Declaración (UTF-8, `\n`, 5 líneas exactas):

```
QuantumShield Rescue Commitment v1
address: <dirección>
pq-algorithm: ML-DSA-65 | SLH-DSA-SHA2-128s
pq-key-sha256: <sha256(llave pública poscuántica), hex>
created: <ISO-8601 UTC, segundos>
```

Archivo JSON:

```json
{
  "format": "qshield-qrc/1",
  "statement": "<declaración>",
  "btcSignature": "<BIP-137 base64>",
  "pqPublicKey": "<hex>",
  "pqSignature": "<base64, contexto 'QuantumShield/v1'>"
}
```

Serialización: `JSON.stringify(c, null, 2) + "\n"`. El `.ots` sella el SHA-256 de esos bytes exactos.

Verificación: (1) formato de la declaración; (2) BIP-137 contra la dirección; (3) `sha256(pqPublicKey) == pq-key-sha256`; (4) firma poscuántica sobre la declaración; (5) `ots verify` sobre el archivo para conocer la fecha real.

## Derivación de llaves

```
entropía (32 bytes) ⇄ 24 palabras BIP-39 (lista inglesa)
semilla_alg = HKDF-SHA256(ikm = entropía, salt = "QuantumShield/v1/keygen", info = nombre_alg, L = 32 | 48)
(pk, sk) = keygen_alg(semilla_alg)
```

## Canario

Direcciones del “Bitcoin Puzzle” (2015) con clave pública expuesta en 2019 y sin gastar. Estado = saldo > 0. Alerta: verde, amarillo si cae una de 140–145 bits, rojo si cae una de ≥150 bits. Verificado contra la cadena el 2026-12-07: el #135 ya estaba resuelto (con un ataque clásico esperable).
