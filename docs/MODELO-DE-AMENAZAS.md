# Modelo de amenazas

## Qué rompe una computadora cuántica

| Primitiva | Uso en Bitcoin | Ataque cuántico | Efecto |
|---|---|---|---|
| ECDSA / Schnorr (secp256k1) | Firmas | **Shor**: rompe por completo | Con la clave pública se obtiene la privada |
| SHA-256 / RIPEMD-160 | Direcciones, minería | **Grover**: raíz cuadrada | 256 → ~128 bits efectivos: sigue siendo seguro |

**Conclusión:** el riesgo está en las **claves públicas visibles**.

## Cuándo es visible una clave pública

| Situación | ¿Expuesta? |
|---|---|
| P2PK (era Satoshi, ~1.7M BTC) | Siempre |
| P2TR / Taproot (`bc1p…`) | Siempre: la dirección es la clave |
| P2PKH / P2WPKH / P2SH / P2WSH **sin gastar nunca** | No, sólo se ve el hash |
| …después de **cualquier** gasto (dirección reutilizada) | Sí, para siempre |
| Mientras una transacción está en el mempool | Sí (~10 min): riesgo de ataque “de corto alcance” si algún día Shor es muy rápido |
| Firmaste un mensaje y lo publicaste | Sí |
| xpub filtrada (servicios, software de contabilidad) | Sí, todas las claves derivadas |

## Amenazas a QuantumShield y mitigaciones

| Amenaza | Mitigación |
|---|---|
| Fallo en la criptografía | No hay criptografía propia: bibliotecas noble/scure, versiones fijadas exactamente, pruebas con vectores externos. Pendiente: auditoría independiente. |
| Cadena de suministro (npm) | Sólo 5 dependencias directas de ejecución; todo el árbol (incluidas las transitivas: `@noble/ciphers` y versiones duplicadas de curves/hashes) es de las familias noble/scure, del mismo autor, sin terceros; `package-lock.json` con hashes; `npm ci` en CI. |
| Web maliciosa o alterada | Sitio estático en GitHub Pages construido por CI desde el código público; CSP estricta sin scripts de terceros. Para máxima seguridad: ejecuta la CLI desde el código. |
| Robo de la frase poscuántica | Nunca sale del dispositivo, nunca se pasa como argumento de línea de comandos. Es independiente de tu semilla de Bitcoin. |
| Privacidad del escáner | La API pública ve las direcciones consultadas; se puede configurar un nodo propio. |
| Privacidad del compromiso | El archivo revela tu clave pública, así que sólo se publica su hash (OpenTimestamps). |
| Atacante cuántico falsifica un compromiso | Puede firmar como tú con ECDSA, pero **no** puede producir un sello de OpenTimestamps con fecha anterior: eso exigiría reescribir bloques de Bitcoin. La fecha del sello es la prueba. |
| Falso positivo del canario | Las claves de 135–145 bits también caen con fuerza bruta clásica (el #130 cayó así en 2024). Por eso cada canario tiene un nivel de alarma distinto. |

## Lo que QuantumShield NO hace (hoy)

- No hace que tus BTC sean resistentes a ataques cuánticos en la cadena principal: eso requiere un soft fork de Bitcoin (p. ej. BIP-360). Lo que hace es prepararte y darte evidencia.
- No custodia fondos ni emite tokens.
- No congela fondos: en Bitcoin nadie puede congelar UTXOs sin las claves. El canario es una alarma, no un interruptor.
