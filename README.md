# QuantumShield BTC 🛡️
[![CI](https://github.com/kevinroses/QuantumShield/actions/workflows/ci.yml/badge.svg)](https://github.com/kevinroses/QuantumShield/actions/workflows/ci.yml) [![Licencia MIT](https://img.shields.io/badge/licencia-MIT-blue.svg)](LICENSE)

**Preparación poscuántica para Bitcoin. Open source, sin custodia, sin servidores.**
*Post-quantum readiness for Bitcoin. Open source, non-custodial, serverless. — [English summary below](#english-summary)*

Una computadora cuántica suficientemente grande podría usar el algoritmo de Shor para obtener la clave privada de cualquier dirección Bitcoin cuya **clave pública** ya sea visible. Hoy no existe esa máquina, pero millones de BTC ya tienen la clave expuesta. QuantumShield te da herramientas para medir el riesgo, vigilarlo y prepararte **sin entregarle tus bitcoins a nadie**.

| Herramienta | Qué hace |
|---|---|
| 🔍 **Escáner de riesgo cuántico** | Dice si la clave pública de una dirección ya es visible (reutilización, Taproot, P2PK conocidos) y qué hacer. |
| 🐤 **Canario cuántico** | Alerta temprana pública basada en direcciones con clave expuesta y rangos de clave pequeños, que caerían antes que cualquier billetera real. Nadie las controla y cualquiera puede verificarlas. |
| 📜 **Compromiso de Rescate Cuántico** | Vincula hoy tu dirección con una llave poscuántica del NIST (ML-DSA / SLH-DSA) y sella esa prueba en la blockchain de Bitcoin con OpenTimestamps. Tus BTC no se mueven. |
| ✅ **Verificador** | Comprueba localmente cualquier compromiso. |
| 🎟️ **Activos de prueba (Runes)** | En regtest y sin BTC real: emite un activo sobre Bitcoin, envíalo, y el destinatario demuestra desde su lado qué recibió (su índice, su wallet y un reto firmado BIP-322). [Detalles](docs/ACTIVOS-RUNES.md) · [Revisión](docs/REVISION.md). |

🌐 **Web:** https://kevinroses.github.io/QuantumShield/

Todo funciona en la **web** (estática, nada sale de tu navegador salvo consultas públicas) y en la **línea de comandos**.

## Empezar

```bash
git clone https://github.com/kevinroses/QuantumShield.git && cd QuantumShield
npm ci
npm test                       # 18+ pruebas, incluidos vectores oficiales y ataques
npm run cli -- scan bc1q...    # escáner
npm run canary                 # canario cuántico
npm run cli -- keygen          # llave poscuántica (24 palabras)
npm run cli -- commit bc1q...  # compromiso de rescate (te pide frase y firma)
npm run cli -- verify qrc-....json
npm run build:web              # web en web/ (sirve la carpeta con cualquier servidor estático)
npm run activos:tools          # activos Runes: descarga bitcoind + ord verificados (sha256)
npm run activos:demo           # Ana emite 1000, envía 125 a Bruno, verificación independiente
npm run activos:ui             # interfaz local: http://127.0.0.1:8790
```

Requisitos: Node.js ≥ 23.6 (ejecuta TypeScript directamente). Sin compilación para la CLI.

## Cómo funciona el Compromiso de Rescate

1. Generas una llave poscuántica: 24 palabras, separadas de tu semilla de Bitcoin.
2. Tu billetera Bitcoin firma (con “Firmar mensaje”, sin mover fondos) una declaración: *“la dirección X está vinculada a la llave poscuántica con huella H”*.
3. La llave poscuántica firma la misma declaración.
4. El hash del archivo se sella en Bitcoin con OpenTimestamps. **Sólo sale el hash**, que no revela nada.

Si algún día Bitcoin adopta un mecanismo de rescate poscuántico (las propuestas tipo *commit-reveal* que se debaten para un soft fork), tendrás una prueba sellada **antes** de la amenaza de que eras el dueño. Mientras tanto, también te sirve como prueba de propiedad ante herederos, auditores o tribunales.

> ⚠️ **Guarda el archivo en privado.** La firma de Bitcoin revela la clave pública de tu dirección. Por eso sólo se publica su hash.

Detalles: [docs/ARQUITECTURA.md](docs/ARQUITECTURA.md) · Modelo de amenazas: [docs/MODELO-DE-AMENAZAS.md](docs/MODELO-DE-AMENAZAS.md) · Hoja de ruta: [docs/HOJA-DE-RUTA.md](docs/HOJA-DE-RUTA.md)

## Principios de seguridad

- **Cero criptografía propia.** Sólo bibliotecas auditables y mínimas: [`@noble/post-quantum`](https://github.com/paulmillr/noble-post-quantum) (FIPS 203/204/205), `@noble/curves`, `@noble/hashes` y `@scure/*`. Versiones fijadas exactamente.
- **Sin custodia y sin servidores.** No hay base de datos, ni cuentas, ni token. No hay nada que hackear en nuestro lado.
- **Separación de dominio.** Las firmas poscuánticas llevan el contexto `QuantumShield/v1` y no sirven en ningún otro protocolo.
- **Doble algoritmo.** ML-DSA (retículos, FIPS 204) por eficiencia y SLH-DSA (sólo hashes, FIPS 205) para quien quiera una seguridad que dependa únicamente de SHA-256.
- **Web endurecida.** CSP estricta, sin scripts de terceros, sin analíticas, sin cookies.
- **Pruebas de ataque.** Las pruebas incluyen manipulación de mensajes, sustitución de llaves, firmas de terceros y vectores externos (BIP-137).

**Ningún software es “inhackeable”.** Lo que sí podemos hacer es minimizar lo que hay que confiar, publicarlo todo y pedirle al mundo que intente romperlo. Lee [SECURITY.md](SECURITY.md) para reportar vulnerabilidades.

> `@noble/post-quantum` aún no tiene una auditoría independiente (su autor la auto-auditó en la v0.6.1). Una auditoría externa de esa biblioteca y de este proyecto es la prioridad nº 1 de la hoja de ruta.

## Contribuir

Este proyecto es de todos. Lee [CONTRIBUTING.md](CONTRIBUTING.md). Ideas bienvenidas: soporte BIP-322 (Taproot), más canarios verificados, traducciones, app móvil, integración con billeteras de hardware.

## Licencia

[MIT](LICENSE). Úsalo, cópialo, mejóralo, incluso comercialmente.

---

## English summary

QuantumShield BTC is a non-custodial, serverless toolkit to get Bitcoin holders ready for quantum computers:

- **Quantum Risk Scanner**: is your address's public key already exposed (reuse, Taproot, known P2PK)?
- **Quantum Canary**: a public early-warning signal based on unspent puzzle addresses whose public keys are exposed and whose key ranges are small (135–160 bits). These would fall long before real 256-bit wallets.
- **Quantum Rescue Commitment**: sign a statement with both your Bitcoin key (BIP-137) and a NIST post-quantum key (ML-DSA-65 or SLH-DSA-SHA2-128s), then timestamp its hash on Bitcoin with OpenTimestamps. This is timestamped evidence of ownership made *before* ECDSA breaks, the kind of proof commit-reveal rescue proposals would need. Your coins never move.

No custom cryptography, no servers, no token, MIT licensed. Contributions and security reviews are very welcome.
