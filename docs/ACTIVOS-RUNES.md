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
| La transferencia existe y está confirmada | `getrawtransaction` → `confirmations ≥ 1` en **su propio nodo** | Bitcoin Core de Bruno (valida él mismo los bloques que recibe por P2P) |
| Comisión de Bitcoin pagada | entradas − salidas, en sats enteros | Bitcoin Core |
| Cuántas unidades lleva cada salida | `/output/<txid>:<n>` en **su** índice ord | Reglas de Runes aplicadas por **el índice de Bruno** |
| La salida con 125 es suya | `getaddressinfo` → `ismine` en **su** wallet | Wallet de Bruno |
| Ana controla la salida con 875 | Bruno genera un **reto aleatorio**, Ana lo firma (BIP-322) con la dirección de esa salida y Bruno verifica la firma con `ord verify`, que no consulta índice ni nodo | Criptografía |
| Nada más se movió | la suma de unidades de la transferencia es 1.000 | Índice de Bruno |

El saldo de la cartera de Ana según **su propio** índice se muestra sólo como dato informativo: **no forma parte de la prueba**.

### Arquitectura: dos participantes, dos infraestructuras

```
 Ana (emisora)                                Bruno (receptor)
 ┌──────────────────────────┐   P2P sólo   ┌──────────────────────────┐
 │ bitcoind  RPC 18443      │ ◄──────────  │ bitcoind  RPC 18453      │
 │           P2P 18444      │  127.0.0.1   │ (sin puertos entrantes)  │
 │ wallet "ana" (firma)     │              │ wallet "bruno"           │
 │ ord index  :8788         │              │ ord index  :8789         │
 └──────────────────────────┘              └──────────────────────────┘
   .data/bitcoin  .data/ord-ana              .data/bitcoin-bruno  .data/ord-bruno-nodo
```

Bruno no comparte con Ana ni el nodo, ni el índice, ni la wallet. Recibe los bloques por P2P y su propio Bitcoin Core los valida. Todo escucha sólo en `127.0.0.1`.

Si el nodo de Bruno se queda aislado, **la prueba falla con un mensaje claro** y la interfaz no muestra ningún saldo ("todavía no lo sé" nunca se presenta como cero). Al reconectar, se pone al día solo. Hay una prueba de integración real para esto.

> Un **txid confirmado no demuestra por sí solo el saldo de un activo.** Bitcoin Core demuestra que la transacción existe, que está confirmada y cuántos sats paga cada salida. Cuántas *unidades del activo* lleva cada salida es una interpretación del OP_RETURN (runestone) según las reglas de Runes, y eso lo calcula un índice (ord).

### Evidencia real (ejecución del 2026-12-07, regtest, con nodo propio de Bruno)

```
[4/4] Prueba desde el lado de Bruno: él controla 125 y Ana conserva 875
  salida 0:    0 unidades ·          0 sats · (OP_RETURN: instrucciones del protocolo)
  salida 1:  875 unidades ·      10000 sats · bcrt1p8qrnuzuvvwtly7e0a0j6q3yqc33058krswxrn0d6shvh0a827t7qz4xf7g
  salida 2:  125 unidades ·      10000 sats · bcrt1p6rtqvlgv64c79ep3qvu4d6ks29pv5yeesaam2z07nnhck4ms652qk9vwf4
  salida 3:    0 unidades ·  624969492 sats · bcrt1plyuvj7xk35ymkly03gslx2jk7x85s8gdgtnj5u049dmn9rnqag3ssp962v
✓ la salida 2 (125 unidades) pertenece a la wallet de Bruno
✓ Ana firmó el reto aleatorio de Bruno con la dirección de la salida 1 (875 unidades); Bruno verificó la firma BIP-322 sin consultar ningún índice

  activo:        DEMOIEQWPWQYQC (suministro 1000, divisibilidad 0)
  grabación:     c0736ed60e7b41f337d7934281918bd38fd89c89b517b91b45ab9d7b123cfe2a, a352a55af486caf98e4179f2ec3e33c70e2484996240926c3c7695dd605083b1
  transferencia  7c9e4c197c0159830d522ab4214ac24412f33aa02b7002984eab1e02a8e83fb2 (1 confirmación, 273 sats de comisión)
```

En tu máquina saldrán otros identificadores: cada ejecución crea un activo nuevo en tu propia cadena regtest. El informe completo queda en `.data/last-demo.json`.

## Verifícalo tú mismo, sin la herramienta

Para no tener que confiar en nuestro código, repite la verificación a mano con los binarios oficiales. Sustituye `<TXID>` y `<RUNA>` por los de tu `.data/last-demo.json`:

```bash
# ord contra el nodo de BRUNO (para la firma de Ana, más abajo, se usa el de Ana)
O="tools/ord/bin/ord.exe --regtest --index-runes --cookie-file=.data/bitcoin-bruno/regtest/.cookie --bitcoin-rpc-url=http://127.0.0.1:18453"
OA="tools/ord/bin/ord.exe --regtest --index-runes --cookie-file=.data/bitcoin/regtest/.cookie --bitcoin-rpc-url=http://127.0.0.1:18443"

# 1. Qué dice la transacción cruda (runestone decodificado desde el nodo de Bruno)
$O decode --txid <TXID>
#  → "edicts": [{"amount":125,"output":2,...}]  (el resto, 875, va a la primera salida no-OP_RETURN)

# 2. Qué ve el índice de Bruno en cada salida
curl -H "Accept: application/json" http://127.0.0.1:8789/output/<TXID>:1
curl -H "Accept: application/json" http://127.0.0.1:8789/output/<TXID>:2
#  Si una salida ya se gastó después (p. ej. `npm test` envía más unidades), ord la muestra
#  con "spent": true y sin runas: las unidades se movieron a otra salida. Usa una demo recién
#  ejecutada (npm run activos:demo) para ver las dos salidas sin gastar.

# 3. Ficha del activo según el índice de Bruno (premine 1000, divisibilidad 0)
curl -H "Accept: application/json" http://127.0.0.1:8789/rune/<RUNA>

# 4. Ana firma un texto que elijas tú; tú verificas la firma sin índice
$OA --data-dir=.data/ord-ana wallet --name ana --server-url=http://127.0.0.1:8788 sign --signer <DIRECCIÓN_SALIDA_1> --text "mi reto 123"
tools/ord/bin/ord.exe verify --address <DIRECCIÓN_SALIDA_1> --text "mi reto 123" --witness <WITNESS>
```

## Modelo de confianza: qué es de confianza y qué no

| Componente | ¿Hay que confiar? | Por qué |
|---|---|---|
| Bitcoin Core 29.5 (binario oficial) | Sí | Valida la cadena. Se descarga de bitcoincore.org y se comprueba su sha256. No se verifica la firma GPG de SHA256SUMS. |
| ord 0.29.1 (binario oficial) | Sí | Es la implementación de referencia de Runes. Su sha256 está fijado en `config.ts`. |
| El nodo de Ana | No para Bruno | Bruno tiene su propio bitcoind, que valida los bloques que recibe. Ana sólo puede negarle bloques (y entonces la prueba falla con un aviso; no se inventa nada), no hacerle aceptar bloques inválidos. |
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
| Nodo de Bruno aislado → la prueba falla con claridad; al reconectar, se recupera sola | Integración real |
| Red equivocada: nodo **real** en signet → rechazo antes de firmar | Integración real |
| Guarda de red con stub de bitcoind | `[MOCK]`, no cuenta como integración |
| Diario idempotente, validadores, `btcToSats`, importes diminutos, CSRF/rebinding | Unitarias |

Las pruebas de integración se omiten (no se simulan) si faltan los binarios.

## Implementado, ejecutado y pendiente

**Implementado y ejecutado de verdad** (Windows 11, Node 26, 2026-12-07): todo lo anterior, con un nodo bitcoind propio para Bruno. 36/36 pruebas en verde, 7 de ellas de integración real. La API de "Verificar" se probó contra un nodo de Bruno aislado de verdad (no muestra saldos) y tras reconectarlo. Demo completa repetida varias veces, también en frío. Verificación manual de los pasos 1–4 de "Verifícalo tú mismo".

**Pendiente:**
- Probar la interfaz web en un navegador real. Su API sí está probada con peticiones HTTP, incluidos los ataques.
- Revisión independiente por GLM: no hay conexión con GLM desde este entorno (ver `docs/REVISION.md`).
- Versión: se usa Bitcoin Core 29.5. El script oficial de ord usa Core 30; probar con 30.x.
- `--no-backup` al grabar: Bitcoin Core ≥ 29 rechaza importar la recovery key de ord ([ordinals/ord#4335]). En regtest el riesgo es despreciable; habría que resolverlo antes de cualquier red real.

Fuera del alcance de esta versión, a propósito: mainnet, Lightning, trading y un segundo protocolo.

## Solución de problemas

| Síntoma | Qué hacer |
|---|---|
| `Cannot obtain a lock on directory … Bitcoin Core is probably already running` | Corregido: `activos:parar` ahora espera a que bitcoind termine de verdad. Si lo ves, espera unos segundos y reintenta. |
| "El nodo de Bruno va N bloques por detrás" | Su nodo no está recibiendo bloques. `npm run activos:estado` debe mostrar 1 par en el nodo de Bruno; si no, `npm run activos:parar` y vuelve a arrancar. |
| `Requested wallet does not exist or is not loaded` | Corregido: la herramienta recarga las wallets tras reiniciar el nodo. Si lo ves, actualiza el código. |
| Error LevelDB sobre `.dbtmp` al arrancar bitcoind | Suele ser el antivirus bloqueando archivos nuevos. Reintenta, o excluye `.data/` del análisis en tiempo real. |
| `ord server no responde` | Mira `.data/logs/ord-<ana\|bruno>.log`. `npm run activos:parar` y vuelve a lanzar la demo. |
| `Resultado incierto … "pending"` | Una operación quedó a medias. Consulta el estado real (`npm run activos:estado` o "Verificar" en la UI) antes de reintentar. |
| `… blocks behind` | El índice va retrasado; la herramienta reintenta sola. |
| `Origen no permitido` / `Host no permitido` en la UI | Abre la interfaz exactamente en `http://127.0.0.1:8790` (no a través de otro dominio o proxy). |
| Puerto ocupado (18443/18444/18453/8788/8789/8790) | Otro proceso los usa. Para la UI: `QS_ASSETS_UI_PORT=8791 npm run activos:ui`. |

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
