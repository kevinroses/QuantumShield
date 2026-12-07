# Registro de revisión del módulo de activos Runes

## Quién hizo qué

- **Implementación inicial:** Devin (commit `bddc9e3`, co-autoría registrada en el commit).
- **Revisión, correcciones y pruebas adicionales:** Claude, con ejecución real en Windows 11.
- **GLM:** **no hubo revisión.** Desde este entorno no hay CLI, MCP, API ni variables de entorno de GLM (comprobado el 2026-12-07). Ninguna respuesta de este documento es de GLM. Abajo está el mensaje para pedirle la revisión.

## Hallazgos y cambios

| # | Hallazgo | Cómo se comprobó | Qué cambió |
|---|---|---|---|
| 1 | "Ana conserva 875" se demostraba con el índice **de Ana**, no desde el lado de Bruno | Lectura de `demo.ts` | Nuevo `proof.ts`: el índice de Bruno lee cada salida, la wallet de Bruno confirma `ismine` y Ana firma un reto aleatorio de Bruno (BIP-322) que Bruno verifica sin índice |
| 2 | La guarda de red y la firma podían apuntar a **nodos distintos**: la guarda usaba `rpcUrl()` y ord firmaba con las constantes `RPC_URL`/`COOKIE_FILE` | Lectura de `rpc.ts` y `runes.ts` | ord recibe la misma URL y cookie que la guarda. Nueva prueba con un nodo **real** en signet |
| 3 | **Coma flotante en importes:** `Math.round(btc * 1e8)` y `btcToSats(String(valor))`. `String(0.0000001)` da `"1e-7"` y rompe con salidas de menos de 100 sats | Prueba de regresión | `rpcExact`: Bitcoin Core → texto decimal exacto → `BigInt` |
| 4 | **CSRF / DNS rebinding** en la UI local: cualquier web podía hacer POST a `/api/parar` | **Reproducido en real:** un POST sin Origin contra el servidor antiguo paró bitcoind y los dos ord (sin pérdida de datos) | Host y Origin obligatorios, JSON obligatorio en POST y ruta estática acotada. El ataque repetido contra el servidor nuevo se rechaza (403) |
| 5 | **Arranque en frío roto:** tras reiniciar bitcoind, las wallets existen pero no están cargadas (`-18`) | Reproducido: con todo parado, la prueba fallaba en 2–3 s | `walletCreate` carga la wallet si ya existe. Nueva prueba de integración de arranque en frío |
| 6 | El ejemplo "real" del documento original (`DEMOFDAPOHUCFS`) | Consultado en el índice: existe (bloque 336, el txid coincide) | Se conserva la conclusión; la doc ahora muestra una ejecución más reciente con la prueba del receptor |
| 7 | Con `rpcExact` los enteros (vout, confirmaciones) también llegaban como texto | Inspección del informe JSON | Conversión explícita con `Number()` |
| 8 | **Bruno compartía el nodo bitcoind de Ana** (sólo el índice era suyo) | Línea de comandos de los procesos | Nodo propio para Bruno (`-connect` sólo a Ana, sin puertos entrantes), con su wallet y su índice. Comprobado desde fuera: procesos, puertos, wallets y pares por nodo |
| 9 | El P2P del nodo de Ana escuchaba en `0.0.0.0` y `::` (visible desde la red local) | `Get-NetTCPConnection` | Todo ligado a `127.0.0.1` |
| 10 | **Error por uno en la sincronización:** `/blockcount` de ord es altura **+ 1**, así que "índice al día" se daba por bueno con un bloque de retraso, justo el de la transferencia | Comparación directa: nodo 593, `/blockcount` 594, `/blockheight` 593 | Se usa `/blockheight`. Lo destapó la prueba de nodo aislado |
| 11 | `activos:parar` volvía antes de que bitcoind terminara: un arranque inmediato chocaba con el bloqueo del datadir | Reproducido con la prueba de arranque en frío (dos nodos) | La parada espera a que el proceso termine |
| 12 | "Verificar" podía responder "no ve el activo" con un nodo o índice retrasado | Prueba real: nodo de Bruno aislado y 2 bloques minados | La API comprueba antes las alturas de los dos nodos y los dos índices; si algo va por detrás, explica qué falta y no muestra saldos |

## Limitaciones conocidas que siguen abiertas

- La interfaz no se ha probado en un navegador real; su API sí.
- Bitcoin Core 29.5 frente a la 30.x que usa el script oficial de ord.

## Mensaje para la revisión de GLM (pendiente)

Pégalo tal cual. No incluye secretos.

---
Eres revisor independiente. No escribas código: cuestiona y busca fallos.

**Objetivo:** en regtest, Ana emite 1.000 unidades (sin decimales) de un activo Runes, envía 125 a Bruno, y se demuestra desde el lado de Bruno que Bruno controla 125 y Ana 875. Sin explorador público y sin confiar en nuestra base de datos.

**Decisión:** Runes con ord 0.29.1 + Bitcoin Core 29.5 en Windows. Se descartaron BRC-20 (el saldo depende de indexadores externos) y Taproot Assets (lnd + tapd + courier por participante).

**Evidencia:** 36/36 pruebas, 7 de integración real (incluidas red equivocada con un nodo signet real, arranque en frío y nodo de Bruno aislado). Prueba del receptor: índice ord de Bruno por salida, `ismine` en su wallet, y un reto BIP-322 aleatorio que firma Ana y Bruno verifica con `ord verify`.

**Dudas concretas:**
1. Bruno tiene su propio bitcoind conectado sólo al de Ana (`-connect`). ¿Qué puede hacer un nodo de Ana malicioso, aparte de negarle bloques?
2. Idempotencia: si `ord wallet send` difunde la transacción y el proceso muere antes de registrar el txid, la operación queda `pending` y se bloquea el reintento. ¿Basta, o hay que firmar sin difundir (`--dry-run` + `walletprocesspsbt`) y guardar el txid antes de difundir?
3. ¿Qué entrada (cenotafio, puntero, dust, reorg en regtest) haría que la prueba del receptor diga "ok" cuando no lo es?

**Formato:** lista numerada; en cada punto: afirmación, severidad (alta/media/baja) y cómo comprobarlo (comando o documentación con versión).
---
