# Hoja de ruta

El orden importa: primero lo que no puede perder dinero de nadie. Después, y sólo con auditorías, lo que custodia valor.

## Fase 0 — Preparación (✅ esta versión)
- [x] Escáner de riesgo cuántico (web + CLI)
- [x] Canario cuántico con datos verificables
- [x] Compromiso de Rescate Cuántico (ML-DSA-65, SLH-DSA) + OpenTimestamps
- [x] Web estática endurecida y CI con pruebas

## Fase 1 — Adopción y confianza
- [ ] Auditoría criptográfica independiente (prioridad nº 1; buscar financiación de OpenSats, HRF Bitcoin Development Fund, Spiral o Brink)
- [ ] BIP-322 para firmar con Taproot y multifirma
- [ ] Escáner de xpub/descriptores (toda la billetera, no sólo una dirección), ejecutable 100 % local
- [ ] Llave poscuántica derivada de una passkey (extensión WebAuthn PRF: FaceID o huella). Nota: la passkey en sí es ECDSA; aquí sólo sirve como fuente de secreto para derivar la llave poscuántica en el dispositivo.
- [ ] Respaldo social de las 24 palabras con Shamir (SLIP-39). La división secreta de Shamir es segura incluso ante computadoras cuánticas.
- [ ] Builds reproducibles y firmados; app de escritorio y móvil (núcleo en Rust con liboqs o RustCrypto)
- [ ] Bug bounty público

## Fase 2 — Puente con Bitcoin
- [ ] Seguir y apoyar BIP-360 y las propuestas de rescate *commit-reveal*; adaptar el formato QRC a lo que la comunidad estandarice
- [ ] Herencia con timelocks (miniscript) + compromisos poscuánticos para los herederos
- [ ] Bóveda en signet: BitVM2 + firmas poscuánticas en la capa de autorización. **Sólo en testnet/signet** hasta tener auditorías completas.

## Fase 3 — Institucional
- [ ] Informes de exposición cuántica para custodios (auditoría de sus direcciones)
- [ ] Sello “Quantum-Ready” verificable: un certificado firmado de que una entidad publicó compromisos para sus direcciones. Medible y honesto, nunca “fondos 100 % a salvo”.

## Lo que deliberadamente NO hacemos todavía
- **Rendimientos / staking:** generar rendimiento implica prestar o rehipotecar BTC, que es justamente lo que hizo caer a Celsius, BlockFi y otros. Contradice la promesa de seguridad.
- **Token propio:** no lo necesita y crearía riesgos regulatorios y de confianza.
- **“Seguro anti-hackeo”:** sólo si lo respalda una aseguradora real y regulada.
