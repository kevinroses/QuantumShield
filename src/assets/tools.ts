/**
 * Descarga, verificación y preparación de los binarios externos:
 * Bitcoin Core (bitcoind) y ord. Versiones y sha256 fijados en config.ts.
 * Extracción con `tar` (bsdtar de Windows maneja .zip), sin dependencias nuevas.
 */
import { createHash } from 'node:crypto';
import { mkdir, readdir, rm, cp, access, writeFile, readFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { TOOLS_DIR, TOOL_VERSIONS, DATA_DIR } from './config.ts';

const run = promisify(execFile);

async function exists(p: string): Promise<boolean> {
  try { await access(p); return true; } catch { return false; }
}

async function sha256File(p: string): Promise<string> {
  return createHash('sha256').update(await readFile(p)).digest('hex');
}

async function download(url: string, dest: string): Promise<void> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Descarga fallida (${res.status} ${res.statusText}): ${url}`);
  const bytes = Buffer.from(await res.arrayBuffer());
  await writeFile(dest, bytes);
}

/** Descarga un zip, comprueba su sha256 y deja el ejecutable en dest/bin. */
async function installTool(
  name: 'bitcoin' | 'ord',
  exeNames: string[],
  destDir: string,
): Promise<void> {
  const meta = TOOL_VERSIONS[name];
  const tmpZip = join(TOOLS_DIR, `${name}-${meta.version}.zip`);
  const tmpExtract = join(TOOLS_DIR, `${name}-${meta.version}.extract`);

  console.log(`Descargando ${name} ${meta.version}…`);
  await download(meta.url, tmpZip);

  const digest = await sha256File(tmpZip);
  if (digest !== meta.sha256) {
    await rm(tmpZip, { force: true });
    throw new Error(
      `sha256 de ${name} ${meta.version} no coincide.\n  esperado: ${meta.sha256}\n  obtenido: ${digest}\nNo se instala nada que no coincida con el hash anclado.`,
    );
  }
  console.log(`sha256 verificado ✓ (${digest.slice(0, 16)}…)`);

  await rm(tmpExtract, { recursive: true, force: true });
  await mkdir(tmpExtract, { recursive: true });
  // Expand-Archive (PowerShell de serie en Windows) extrae .zip
  await run('powershell.exe', [
    '-NoProfile', '-Command',
    `Expand-Archive -LiteralPath "${tmpZip}" -DestinationPath "${tmpExtract}" -Force`,
  ]);
  await rm(tmpZip, { force: true });

  // busca los ejecutables dentro de la estructura extraída y los copia a destDir/bin
  await rm(destDir, { recursive: true, force: true });
  const binDir = join(destDir, 'bin');
  await mkdir(binDir, { recursive: true });
  const found = new Map<string, string>();
  const queue = [tmpExtract];
  while (queue.length && found.size < exeNames.length) {
    const dir = queue.shift()!;
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) queue.push(full);
      else if (exeNames.includes(entry.name)) found.set(entry.name, full);
    }
  }
  for (const exeName of exeNames) {
    const src = found.get(exeName);
    if (!src) throw new Error(`El zip de ${name} no contiene ${exeName}`);
    await cp(src, join(binDir, exeName));
  }
  await rm(tmpExtract, { recursive: true, force: true });
  console.log(`${name} instalado en ${binDir}`);
}

/** Asegura que bitcoind y ord están listos. Idempotente: no descarga dos veces. */
export async function ensureTools(): Promise<{ bitcoind: string; ord: string }> {
  await mkdir(TOOLS_DIR, { recursive: true });
  await mkdir(DATA_DIR, { recursive: true });
  const { bitcoin, ord } = TOOL_VERSIONS;
  if (!(await exists(bitcoin.exe))) {
    await installTool('bitcoin', ['bitcoind.exe', 'bitcoin-cli.exe'], join(TOOLS_DIR, 'bitcoin'));
  }
  if (!(await exists(ord.exe))) {
    await installTool('ord', ['ord.exe'], join(TOOLS_DIR, 'ord'));
  }
  return { bitcoind: bitcoin.exe, ord: ord.exe };
}

/** Para pruebas y diagnóstico. */
export async function toolsStatus(): Promise<{ bitcoin: boolean; ord: boolean }> {
  return {
    bitcoin: await exists(TOOL_VERSIONS.bitcoin.exe),
    ord: await exists(TOOL_VERSIONS.ord.exe),
  };
}
