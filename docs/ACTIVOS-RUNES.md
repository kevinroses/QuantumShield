# Activos de prueba sobre Bitcoin (Runes, regtest)

Herramienta local, en español, para **emitir un activo de prueba sobre la
blockchain de Bitcoin, enviarlo y verificar qué recibió el destinatario** —
sin BTC real, sin explorador público y sin confiar en una cifra que solo
exista en nuestra base de datos.

> **BTC es la moneda nativa** de la blockchain de Bitcoin. Lo que emite esta
> herramienta es un **activo Runes**, un token de un protocolo *sobre* esa red.
> La interfaz deja clara esa diferencia en todo momento.

## Prueba de éxito de la primera versión

En regtest, **Ana** graba un activo de 1.000 unidades (divisibilidad 0), envía
125 a **Bruno**, y la herramienta demuestra —desde el índice **independiente**
de Bruno— que Bruno controla 125 y Ana conserva 875.

## Por qué Runes y no BRC-20 o Taproot Assets

| Criterio | Runes (ord) | BRC-20 | Taproot Assets |
|---|---|---|---|
| Soporte real de regtest | ✓ (`ord --index-runes`) | parcial | ✓ |
| Cómo verifica el receptor | su propio índice de la cadena | indexadores de terceros | pruebas locales (tapd) |
| Servicios a mantener | bitcoind + ord | bitcoind + indexador externo | bitcoind + lnd + tapd (3 demonios) |
| Emisión | `ord wallet batch` (commit + reveal) | inscripciones + convenciones | `tapcli` |

**Decisión**: Runes. Un solo servicio adicional sobre bitcoind y la
verificación del receptor se deriva de la cadena por **su propio índice**.
BRC-20 depende de indexadores de terceros (mala verificación local) y
Taproot Assets exige mantener tres demonios. Un `txid` confirmado **no**
demuestra por sí solo el saldo de un activo: hace falta el índice del
protocolo — por eso Bruno tiene el suyo.

## Arquitectura

```
src/assets/
  config.ts    rutas, puertos, versiones y sha256 anclados de bitcoind + ord
  tools.ts     descarga verificada (sha256) e instalación de los binarios
  rpc.ts       cliente JSON-RPC de bitcoind (cookie) + guarda de red regtest
  env.ts       arranque/parada de bitcoind y de DOS servidores ord independientes
  runes.ts     operaciones de cartera: crear, recibir, grabar, enviar, saldos
  journal.ts   diario idempotente (anti doble clic / reintento duplicado)
  demo.ts      escenario Ana 1000 → 125 + 875 con informe de evidencia
  cli.ts       comandos: tools / estado / demo / parar / ui
  server.ts    API local (solo 127.0.0.1) para la interfaz
  ui/          interfaz estática en español (Emitir / Enviar / Verificar)
```

- **Dos índices ord independientes** (Ana puerto 8788, Bruno 8789), cada uno
  con su directorio de datos, sobre el mismo bitcoind regtest (RPC 18443).
  La verificación de Bruno nunca reutiliza el índice de Ana.
- **Guarda de red**: cada operación comprueba contra el nodo real
  (`getblockchaininfo.chain === 'regtest'`) antes de firmar o enviar. No es
  una etiqueta en pantalla.
- **Cantidades enteras**: unidades de runa y sats siempre como `BigInt`.
  La conversión BTC→sats usa aritmética de cadenas, nunca float.
- **Diario idempotente**: `.data/journal.jsonl`, append-only. Un reintento con
  los mismos parámetros devuelve el txid registrado sin volver a ejecutar. Si
  una operación quedó `pending` (resultado incierto), se rehúsa reintentar
  hasta consultar el estado real.

## Empezar

```bash
npm run activos:tools   # descarga bitcoind 29.5 y ord 0.29.1 (sha256 anclado)
npm run activos:demo    # escenario completo con evidencia
npm run activos:ui      # interfaz web en http://127.0.0.1:8790
npm run activos:estado  # ¿está el entorno levantado?
npm run activos:parar   # detiene bitcoind y los servidores ord
```

Requisitos: Node.js ≥ 23.6 y Windows (los binarios descargados son para
Windows; en otros SO habría que apuntar `TOOL_VERSIONS` a sus builds).

## Evidencia que produce la demo

- Identificador del activo (nombre de la runa) y parámetros (suministro,
  divisibilidad).
- `txid` de la grabación (commit y reveal) y de la transferencia.
- Confirmaciones de la transferencia y **comisión real en sats**
  (prevouts − outputs, calculada desde el nodo).
- Saldos de Ana y Bruno **según cada índice independiente**.
- Informe completo en `.data/last-demo.json`.

Ejemplo real de salida (regtest, 2026-12-07):

```
[1/4] Ana graba el activo DEMOFDAPOHUCFS (suministro 1000, divisibilidad 0)
✓ grabado txids: 39ac422ce680…, 6d047bd7f085…
[2/4] Ana envía 125 unidades a Bruno
✓ enviado txid: 1d1a67a7202b… · confirmaciones: 1 · comisión: 273 sats
[3/4] Verificación en el índice de Bruno
✓ Bruno controla 125 unidades según SU índice
[4/4] Saldo de Ana según su propio índice
✓ Ana conserva 875 unidades
```

## Seguridad

- **Solo regtest**: la guarda lo comprueba contra el nodo real. No hay forma
  configurada de operar en mainnet/testnet con esta herramienta.
- **Sin datos personales ni semillas en el repositorio**: todo vive en
  `.data/` (ignorado por git). Las carteras son de regtest y desechables.
  La salida de `wallet create` (que contiene el mnemónico) se captura y
  descarta, nunca se registra.
- **Servidores locales**: ord escucha solo en `127.0.0.1` (`--address
  127.0.0.1`); la interfaz y su API también (bind 127.0.0.1:8790), con CSP
  estricta y sin dependencias de terceros.
- **Firma en el backend**: el navegador jamás toca claves.
- **Anti-duplicación**: doble clic o reintento tras timeout no duplican
  emisiones ni envíos (diario idempotente).

## Verificación y pruebas

```bash
npm test
```

- **Integración real** (se omiten automáticamente si falta `npm run
  activos:tools`): demo completa, saldo insuficiente, reintento sin
  duplicación, segunda ejecución sin alterar la primera.
- **Unitarias**: guarda de red con *stub* de bitcoind (mock identificado, no
  cuenta como integración), diario idempotente, conversión exacta de
  cantidades, validadores de la API.

## Limitaciones conocidas

- `--no-backup` al grabar: Bitcoin Core ≥ 29 rechaza la importación de la
  recovery key de ord ([ordinals/ord#4335]). En regtest, con minado
  controlado, el riesgo de perder un commit atascado es despreciable; en
  mainnet habría que resolverlo antes.
- La demo minera bloques automáticamente para desbloquear el flujo
  commit→reveal; eso solo es posible en regtest.
- Un solo protocolo (Runes), una tarifa fija de 1 sat/vB, divisibilidad 0.
  Añadir mainnet, Lightning, trading o un segundo protocolo queda
  explícitamente fuera del MVP.

## Solución de problemas

| Síntoma | Qué hacer |
|---|---|
| `bitcoind arrancó pero no responde por RPC` | Mira `.data/logs/bitcoind.log`. Si aparece un error LevelDB sobre `.dbtmp`, casi siempre es el antivirus bloqueando archivos nuevos: reintenta (suele ser transitorio). |
| `ord server no responde` | Mira `.data/logs/ord-<ana|bruno>.log`. `npm run activos:parar` y vuelve a arrancar con la demo. |
| `Resultado incierto … "pending"` | Una operación quedó a medias. Consulta el estado real (`npm run activos:estado`, o verifica el activo en la UI) antes de reintentar. |
| `ord falló: … blocks behind` | El índice va retrasado; la herramienta reintenta sola. Si persiste, espera unos segundos. |
| Puerto ocupado (18443/8788/8789/8790) | Otro proceso los usa; ajusta los puertos en `src/assets/config.ts` y `server.ts`. |

[ordinals/ord#4335]: https://github.com/ordinals/ord/issues/4335
