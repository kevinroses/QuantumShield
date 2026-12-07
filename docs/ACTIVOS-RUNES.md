# Activos de prueba sobre Bitcoin (Runes, regtest)

Herramienta local, en español, para **emitir un activo de prueba sobre Bitcoin, enviarlo y demostrar qué recibió el destinatario**. Funciona sin BTC real, sin un explorador público y sin confiar en una cifra que sólo exista en una base de datos.

> **BTC es la moneda nativa** de Bitcoin. Lo que emite esta herramienta es un **activo Runes**: un token de un protocolo que funciona *sobre* Bitcoin. Bitcoin Core no sabe nada de él; su saldo se obtiene aplicando las reglas de Runes a las transacciones de Bitcoin.

## En 3 comandos

```bash
npm ci
npm run activos:tools   # descarga Bitcoin Core 29.5 + ord 0.29.1 (sha256 verificado)
npm run activos:demo    # Ana emite 1000, envía 125 a Bruno, Bruno lo demuestra
```

Requisitos: Windows 10/11 x64, Node.js ≥ 23.6. No hacen falta Docker, WSL, PHP ni BTC real.

Otros comandos: `npm run activos:ui` (interfaz en http://127.0.0.1:8790), `npm run activos:estado`, `npm run activos:parar`.

## La prueba de éxito y cómo se demuestra

En regtest, **Ana** emite el activo `DEMO…` (1.000 unidades, sin decimales), envía **125** a **Bruno**, y la demo demuestra **desde el lado de Bruno** que Bruno controla 125 y Ana conserva 875.

| Qué se afirma | Cómo lo comprueba Bruno | Fuente de verdad |
|---|---|---|
| La transferencia existe y está confirmada | `getrawtransaction` → `confirmations ≥ 1` | Bitcoin Core |
| Comisión de Bitcoin pagada | entradas − salidas, en sats enteros | Bitcoin Core |
| Cuántas unidades lleva cada salida | `/output/<txid>:<n>` en **su** índice ord | Reglas de Runes aplicadas por **el índice de Bruno** |
| La salida con 125 es suya | `getaddressinfo` → `ismine` en **su** wallet | Wallet de Bruno |
| Ana controla la salida con 875 | Bruno genera un **reto aleatorio**, Ana lo firma (BIP-322) con la dirección de esa salida y Bruno verifica la firma con `ord verify`, que no consulta índice ni nodo | Criptografía |
| Nada más se movió | la suma de unidades de la transferencia es 1.000 | Índice de Bruno |

El saldo de la cartera de Ana según **su propio** índice se muestra sólo como dato informativo: **no forma parte de la prueba**.

> Un **txid confirmado no demuestra por sí solo el saldo de un activo.** Bitcoin Core demuestra que la transacción existe, que está confirmada y cuántos sats paga cada salida. Cuántas *unidades del activo* lleva cada salida es una interpretación del OP_RETURN (runestone) según las reglas de Runes, y eso lo calcula un índice (ord).

### Evidencia real (ejecución del 2026-12-07, regtest)

```
[4/4] Prueba desde el lado de Bruno: él controla 125 y Ana conserva 875
  salida 0:    0 unidades ·          0 sats · (OP_RETURN: instrucciones del protocolo)
  salida 1:  875 unidades ·      10000 sats · bcrt1p9y7aupxp32yv62tcm4e7umtuj83cg63e39cwepjsml8frxgfhr3q5mk5c9
  salida 2:  125 unidades ·      10000 sats · bcrt1pga0aca3yk69z6y2cljkmc3al5cc9k48369x5p5sfcpg7nxj9axzqmt8uj8
  salida 3:    0 unidades · 1249866451 sats · bcrt1pgmmga4997fy03q5pvfwypfxh5erzf7qkltl7g3gx2ggyujp2h34sttk2pp
✓ la salida 2 (125 unidades) pertenece a la wallet de Bruno
✓ Ana firmó el reto aleatorio de Bruno con la dirección de la salida 1 (875 unidades); Bruno verificó la firma BIP-322 sin consultar ningún índice

  activo:        DEMOAOJVCECWWU (suministro 1000, divisibilidad 0)
  grabación:     c974df9d29c4aafeb89df875253df057c1c56137be3fb37afa3e7006647addca, 5cec4ba94f1a40123834faae50f8d4a8866d373a81ca70937178604eb62abf71
  transferencia  f46af8675accb7528223effdb56cb2e27fa9de02ac791cb89a2ddf269d416cf9 (1 confirmación, 273 sats de comisión)
```

En tu máquina saldrán otros identificadores: cada ejecución crea un activo nuevo en tu propia cadena regtest. El informe completo queda en `.data/last-demo.json`.

## Verifícalo tú mismo, sin la herramienta

Para no tener que confiar en nuestro código, repite la verificación a mano con los binarios oficiales. Sustituye `<TXID>` y `<RUNA>` por los de tu `.data/last-demo.json`:

```bash
O="tools/ord/bin/ord.exe --regtest --index-runes --cookie-file=.data/bitcoin/regtest/.cookie --bitcoin-rpc-url=http://127.0.0.1:18443"

# 1. Qué dice la transacción cruda (runestone decodificado desde el nodo)
$O decode --txid <TXID>
#  → "edicts": [{"amount":125,"output":2,...}]  (el resto, 875, va a la primera salida no-OP_RETURN)

# 2. Qué ve el índice de Bruno en cada salida
curl -H "Accept: application/json" http://127.0.0.1:8789/output/<TXID>:1
curl -H "Accept: application/json" http://127.0.0.1:8789/output/<TXID>:2

# 3. Ficha del activo según el índice de Bruno (premine 1000, divisibilidad 0)
curl -H "Accept: application/json" http://127.0.0.1:8789/rune/<RUNA>

# 4. Ana firma un texto que elijas tú; tú verificas la firma sin índice
$O --data-dir=.data/ord-ana wallet --name ana --server-url=http://127.0.0.1:8788 sign --signer <DIRECCIÓN_SALIDA_1> --text "mi reto 123"
tools/ord/bin/ord.exe verify --address <DIRECCIÓN_SALIDA_1> --text "mi reto 123" --witness <WITNESS>
```

## Modelo de confianza: qué es de confianza y qué no

| Componente | ¿Hay que confiar? | Por qué |
|---|---|---|
| Bitcoin Core 29.5 (binario oficial) | Sí | Valida la cadena. Se descarga de bitcoincore.org y se comprueba su sha256. No se verifica la firma GPG de SHA256SUMS. |
| ord 0.29.1 (binario oficial) | Sí | Es la implementación de referencia de Runes. Su sha256 está fijado en `config.ts`. |
| **Un único bitcoind para los dos índices** | **Limitación** | Hoy Ana y Bruno tienen índices ord **distintos** (datos y puertos propios), pero ambos leen **el mismo** nodo bitcoind. Bruno no reutiliza el índice de Ana, pero sí su nodo. Pendiente: un nodo por participante (ver Pendiente). |
| Nuestro código (`src/assets/`) | No para el resultado | Todo lo que afirma se puede repetir a mano con los comandos de arriba. |
| `.data/journal.jsonl` | No para saldos | Sólo sirve para evitar duplicados. Ningún saldo sale de ahí. |
| La red (regtest) | Comprobada | La herramienta consulta `getblockchaininfo.chain` en el nodo real **antes de cada firma**. El nodo que comprueba la guarda es exactamente el mismo con el que firma ord. |

## Seguridad: fallos que cuestan dinero

- **Sólo regtest, comprobado contra el nodo real.** Hay una prueba de integración con un nodo **real** en signet (sin conexiones de red, en una carpeta temporal): la guarda y un envío real se detienen antes de firmar.
- **Sin coma flotante.** Los importes en BTC se leen como el **texto decimal exacto** que envía Bitcoin Core (`JSON.parse` con acceso al texto fuente) y se convierten a sats enteros (`BigInt`).
- **Anti-duplicación.** Un doble clic o un reintento tras un timeout devuelve la operación ya registrada. Si el resultado es incierto (`pending`), la herramienta se niega a reintentar hasta que se consulte el estado real.
- **Carteras dedicadas.** Las wallets `ana` y `bruno` son de regtest y las crea la herramienta. Nunca se abre una wallet personal y la frase semilla que imprime ord no se registra.
- **Interfaz local blindada.** Sólo escucha en `127.0.0.1`. Las peticiones que cambian algo exigen `Origin` propio y `Content-Type: application/json`, y se rechaza cualquier `Host` ajeno. Así, una web abierta en el navegador no puede emitir, enviar ni parar nada (CSRF / DNS rebinding). CSP estricta, sin dependencias externas.
- **Nada se borra.** La demo crea un activo nuevo en cada ejecución y no toca los anteriores (hay una prueba para eso).

## Pruebas

```bash
npm test
```

| Prueba | Tipo |
|---|---|
| Demo completa 1000 → 125 + 875 con prueba del receptor (ismine + BIP-322) | Integración real |
| Saldo insuficiente → error claro | Integración real |
| Reintento del mismo envío → mismo txid, sin duplicar | Integración real |
| Segunda demo no altera los activos de la primera | Integración real |
| Arranque en frío: todo parado → la demo levanta el entorno y recarga las wallets | Integración real |
| Red equivocada: nodo **real** en signet → rechazo antes de firmar | Integración real |
| Guarda de red con stub de bitcoind | `[MOCK]`, no cuenta como integración |
| Diario idempotente, validadores, `btcToSats`, importes diminutos, CSRF/rebinding | Unitarias |

Las pruebas de integración se omiten (no se simulan) si faltan los binarios.

## Implementado, ejecutado y pendiente

**Implementado y ejecutado de verdad** (Windows 11, Node 26, 2026-12-07): todo lo anterior. 35/35 pruebas en verde, 6 de ellas de integración real. Demo completa repetida varias veces, también en frío. Verificación manual de los pasos 1–4 de "Verifícalo tú mismo".

**Pendiente:**
- Un bitcoind propio para Bruno, conectado por P2P al de Ana, para que la verificación no comparta ni siquiera el nodo.
- Probar la interfaz web en un navegador real. Su API sí está probada con peticiones HTTP, incluidos los ataques.
- Revisión independiente por GLM: no hay conexión con GLM desde este entorno (ver `docs/REVISION.md`).
- Versión: se usa Bitcoin Core 29.5. El script oficial de ord usa Core 30; probar con 30.x.
- `--no-backup` al grabar: Bitcoin Core ≥ 29 rechaza importar la recovery key de ord ([ordinals/ord#4335]). En regtest el riesgo es despreciable; habría que resolverlo antes de cualquier red real.

Fuera del alcance de esta versión, a propósito: mainnet, Lightning, trading y un segundo protocolo.

## Solución de problemas

| Síntoma | Qué hacer |
|---|---|
| `Requested wallet does not exist or is not loaded` | Corregido: la herramienta recarga las wallets tras reiniciar el nodo. Si lo ves, actualiza el código. |
| Error LevelDB sobre `.dbtmp` al arrancar bitcoind | Suele ser el antivirus bloqueando archivos nuevos. Reintenta, o excluye `.data/` del análisis en tiempo real. |
| `ord server no responde` | Mira `.data/logs/ord-<ana\|bruno>.log`. `npm run activos:parar` y vuelve a lanzar la demo. |
| `Resultado incierto … "pending"` | Una operación quedó a medias. Consulta el estado real (`npm run activos:estado` o "Verificar" en la UI) antes de reintentar. |
| `… blocks behind` | El índice va retrasado; la herramienta reintenta sola. |
| `Origen no permitido` / `Host no permitido` en la UI | Abre la interfaz exactamente en `http://127.0.0.1:8790` (no a través de otro dominio o proxy). |
| Puerto ocupado (18443/8788/8789/8790) | Otro proceso los usa. Para la UI: `QS_ASSETS_UI_PORT=8791 npm run activos:ui`. |

## Arquitectura

```
src/assets/
  config.ts    rutas, puertos, versiones y sha256 fijados
  tools.ts     descarga verificada (sha256) de los binarios
  rpc.ts       JSON-RPC de bitcoind (cookie), modo de importes exactos y guarda de red
  env.ts       arranque y parada de bitcoind y de dos servidores ord independientes
  runes.ts     carteras, grabar, enviar, saldos, firma BIP-322
  proof.ts     prueba desde el lado del receptor
  journal.ts   diario idempotente
  demo.ts      escenario 1000 → 125 + 875 con informe de evidencia
  server.ts    API local con defensas CSRF y rebinding
  ui/          interfaz en español: Emitir / Enviar / Verificar
```

[ordinals/ord#4335]: https://github.com/ordinals/ord/issues/4335
