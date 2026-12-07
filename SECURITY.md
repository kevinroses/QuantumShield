# Política de seguridad

## Reportar una vulnerabilidad

**No abras un issue público.** Usa el reporte privado de GitHub: pestaña *Security → Report a vulnerability* de este repositorio.

Incluye: componente afectado, pasos para reproducirlo e impacto. Respondemos en un máximo de 72 h y publicamos un aviso con crédito al investigador (si lo desea) una vez corregido.

## Alcance prioritario

1. Verificación de firmas (BIP-137, ML-DSA, SLH-DSA): cualquier forma de que `verifyCommitment` acepte un compromiso falso.
2. Derivación de llaves: pérdida de entropía, colisiones entre algoritmos.
3. Web: XSS, evasión de la CSP, fugas de la frase de recuperación.
4. Formato `.ots`: archivos que el cliente oficial no pueda verificar.
5. Escáner: falsos negativos (decir “seguro” cuando la clave está expuesta).

Los errores en las dependencias (`@noble/*`, `@scure/*`) repórtalos también a su autor.
