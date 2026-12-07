#!/usr/bin/env node
/**
 * activos — emisión y transferencia de activos de prueba sobre Bitcoin (Runes, regtest).
 * BTC es la moneda nativa; lo que emite esta herramienta es un activo de un
 * protocolo sobre Bitcoin. Solo regtest: la red se comprueba contra el nodo.
 */
import { runDemo } from './demo.ts';
import { environmentStatus, stopEnvironment } from './env.ts';
import { ensureTools } from './tools.ts';

const C = { red: '\x1b[31m', green: '\x1b[32m', yellow: '\x1b[33m', bold: '\x1b[1m', dim: '\x1b[2m', reset: '\x1b[0m' };

const HELP = `${C.bold}activos${C.reset} — activos de prueba sobre Bitcoin (Runes, solo regtest)

  tools     Descarga y verifica bitcoind + ord (sha256 anclado)
  estado    ¿Está el entorno levantado? (no arranca nada)
  demo      Escenario completo: Ana emite 1000, envía 125 a Bruno, verificación independiente
  parar     Detiene bitcoind y los servidores ord
  ui        Interfaz web local (Emitir / Enviar / Verificar) en 127.0.0.1

Requisitos: Node ≥ 23.6. Todo el estado vive en .data/ y no se borra entre ejecuciones.`;

async function main(): Promise<void> {
  const [cmd] = process.argv.slice(2);
  switch (cmd) {
    case 'tools': {
      console.log('Descargando binarios verificados (una sola vez)…\n');
      await ensureTools();
      console.log(`\n${C.green}✓ Listo.${C.reset} Ahora puedes ejecutar: npm run activos:demo`);
      break;
    }
    case 'estado': {
      const s = await environmentStatus();
      const { toolsStatus } = await import('./tools.ts');
      const t = await toolsStatus();
      console.log(`bitcoind Ana:   ${s.bitcoin}${s.chain ? ` (${s.chain}, ${s.blocks} bloques)` : ''}`);
      console.log(`bitcoind Bruno: ${s.bitcoinBruno}${s.brunoBlocks !== null ? ` (${s.brunoBlocks} bloques, ${s.brunoPeers} par${s.brunoPeers === 1 ? '' : 'es'}${s.brunoPeers === 0 ? ` ${C.yellow}— sin conexión con Ana${C.reset}` : ''})` : ''}`);
      if (s.blocks !== null && s.brunoBlocks !== null && s.brunoBlocks < s.blocks)
        console.log(`${C.yellow}El nodo de Bruno va ${s.blocks - s.brunoBlocks} bloques por detrás; se pondrá al día solo si está conectado.${C.reset}`);
      console.log(`ord Ana:        ${s.ordAna}`);
      console.log(`ord Bruno:      ${s.ordBruno}`);
      console.log(`binarios:       bitcoin=${t.bitcoin ? '✓' : '✗'} ord=${t.ord ? '✓' : '✗'}${!t.bitcoin || !t.ord ? ` → ${C.bold}npm run activos:tools${C.reset}` : ''}`);
      if (s.bitcoin === 'stopped') console.log(`\nArranque: ${C.bold}npm run activos:demo${C.reset}`);
      break;
    }
    case 'demo': {
      const report = await runDemo();
      console.log(`\n${C.green}${C.bold}✓ Demo completada y verificada.${C.reset}`);
      void report;
      break;
    }
    case 'parar': {
      const actions = await stopEnvironment();
      console.log(actions.length ? actions.join('\n') : 'El entorno ya estaba parado.');
      break;
    }
    case 'ui': {
      const { startUi } = await import('./server.ts');
      await startUi();
      break;
    }
    default:
      console.log(HELP);
  }
}

main().catch((e: Error) => {
  console.error(`${C.red}Error:${C.reset} ${e.message}`);
  process.exitCode = 1;
});
