/**
 * Prueba de INTEGRACIÓN real (sin mocks) de la guarda de red: arranca un
 * bitcoind en SIGNET, aislado (sin conexiones de red, datadir temporal), y
 * comprueba que la herramienta se niega a operar ANTES de firmar.
 * Se omite si faltan los binarios.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TOOL_VERSIONS } from '../src/assets/config.ts';
import { toolsStatus } from '../src/assets/tools.ts';

const tools = await toolsStatus();
const opts = { skip: tools.bitcoin && tools.ord ? false : 'faltan binarios: ejecuta "npm run activos:tools"', timeout: 120_000 };

test('integración: un nodo real en signet se rechaza antes de firmar (red equivocada)', opts, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'runas-signet-'));
  const port = 38443;
  const node = spawn(TOOL_VERSIONS.bitcoin.exe, [
    '-signet', `-datadir=${dir}`, '-connect=0', '-listen=0', '-dnsseed=0', '-server=1',
    `-rpcport=${port}`, '-rpcbind=127.0.0.1', '-rpcallowip=127.0.0.1', '-disablewallet=0',
  ], { stdio: 'ignore', windowsHide: true });
  process.env.QS_ASSETS_RPC_URL = `http://127.0.0.1:${port}`;
  process.env.QS_ASSETS_COOKIE_FILE = join(dir, 'signet', '.cookie');
  const { rpc, assertRegtest } = await import('../src/assets/rpc.ts');
  try {
    // esperar a que el nodo signet responda
    const end = Date.now() + 60_000;
    for (;;) {
      try {
        if (existsSync(process.env.QS_ASSETS_COOKIE_FILE)) {
          const info = await rpc<{ chain: string }>('getblockchaininfo');
          assert.equal(info.chain, 'signet', 'el nodo de prueba debe estar realmente en signet');
          break;
        }
      } catch (e) {
        if (Date.now() > end) throw e;
      }
      await new Promise((r) => setTimeout(r, 400));
    }
    await assert.rejects(assertRegtest(), /RED EQUIVOCADA.*signet/);
    // una operación que firmaría también se detiene en la guarda, antes de invocar ord
    const { sendRunes } = await import('../src/assets/runes.ts');
    await assert.rejects(sendRunes('ana', 'DEMOXXXXXXXXXX', 1n, 'tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx'), /RED EQUIVOCADA/);
    await assert.rejects(import('../src/assets/runes.ts').then((m) => m.walletSats('ana')), /RED EQUIVOCADA/);
  } finally {
    await rpc('stop').catch(() => node.kill());
  }
});
