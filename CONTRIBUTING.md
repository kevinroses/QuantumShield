# Contribuir

¡Gracias! Este proyecto existe para que el código sea de todos.

1. Haz un fork y crea una rama.
2. `npm ci && npm test && npm run typecheck`
3. Cada cambio en criptografía o verificación **debe** traer pruebas, idealmente con vectores externos y casos de ataque.
4. Abre un pull request explicando el qué y el porqué.

## Reglas de oro
- Nada de criptografía casera. Si hace falta una primitiva, usa una biblioteca auditada y fija su versión exacta.
- Nada de dependencias nuevas sin discutirlo en un issue.
- Nada que custodie fondos de usuarios en mainnet sin auditoría.
- Para añadir un canario, incluye la verificación on-chain (enlace a la transacción que expone la clave).

## Ideas para empezar
BIP-322 (Taproot) · escáner de xpub local · traducciones · SLIP-39 · más vectores de prueba · accesibilidad de la web.
