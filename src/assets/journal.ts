/**
 * Diario de operaciones: registro append-only en .data/journal.jsonl.
 *
 * Regla anti-duplicación: cada operación (emitir, enviar) tiene una clave
 * determinista (hash de sus parámetros canónicos). Si la clave ya terminó
 * "done", se devuelve el resultado registrado SIN volver a ejecutar. Si quedó
 * "pending" (proceso interrumpido), se rehúsa reintentar: hay que consultar
 * el estado real en la cadena antes de volver a lanzar la operación.
 * Las operaciones "failed" (error conocido, sin txid) sí pueden reintentarse.
 */
import { createHash } from 'node:crypto';
import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { JOURNAL_FILE } from './config.ts';

export type JournalStatus = 'pending' | 'done' | 'failed';

export interface JournalEntry<T = unknown> {
  key: string;
  op: string;
  status: JournalStatus;
  at: string;
  result?: T;
  error?: string;
}

export class UncertainResultError extends Error {
  entry: JournalEntry;
  constructor(entry: JournalEntry) {
    super(
      `Resultado incierto para ${entry.op} (${entry.key.slice(0, 12)}…): quedó "pending` +
        ` (¿se interrumpió el proceso?). Consulta el estado real en la cadena antes de reintentar.`,
    );
    this.name = 'UncertainResultError';
    this.entry = entry;
  }
}

export function operationKey(op: string, params: Record<string, unknown>): string {
  const canonical = JSON.stringify([op, Object.keys(params).sort().map((k) => [k, String(params[k])])]);
  return createHash('sha256').update(canonical).digest('hex');
}

async function readEntries(file: string = JOURNAL_FILE): Promise<JournalEntry[]> {
  try {
    const text = await readFile(file, 'utf8');
    return text
      .split('\n')
      .filter((l) => l.trim())
      .map((l) => JSON.parse(l) as JournalEntry);
  } catch {
    return [];
  }
}

async function append(entry: JournalEntry, file: string = JOURNAL_FILE): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  await appendFile(file, JSON.stringify(entry) + '\n');
}

/** Última entrada registrada para una clave (gana la última línea). */
export async function journalStatus(key: string, file: string = JOURNAL_FILE): Promise<JournalEntry | undefined> {
  const entries = await readEntries(file);
  let last: JournalEntry | undefined;
  for (const e of entries) if (e.key === key) last = e;
  return last;
}

export interface JournalOutcome<T> {
  cached: boolean; // true si se devolvió el resultado ya registrado, sin re-ejecutar
  result: T;
  entry: JournalEntry<T>;
}

/**
 * Ejecuta fn bajo protección del diario. fn debe ser la operación real
 * (emitir/enviar) y su resultado debe contener la evidencia (txid, runa…).
 */
export async function journalRun<T>(
  op: string,
  key: string,
  fn: () => Promise<T>,
  file: string = JOURNAL_FILE,
): Promise<JournalOutcome<T>> {
  const previous = await journalStatus(key, file);
  if (previous?.status === 'done') {
    return { cached: true, result: previous.result as T, entry: previous as JournalEntry<T> };
  }
  if (previous?.status === 'pending') throw new UncertainResultError(previous);

  await append({ key, op, status: 'pending', at: new Date().toISOString() }, file);
  try {
    const result = await fn();
    const entry: JournalEntry<T> = { key, op, status: 'done', at: new Date().toISOString(), result };
    await append(entry, file);
    return { cached: false, result, entry };
  } catch (e) {
    const msg = (e as Error).message;
    await append({ key, op, status: 'failed', at: new Date().toISOString(), error: msg }, file);
    throw e;
  }
}
