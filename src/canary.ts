/**
 * Canario Cuántico: un sistema de alerta temprana público y verificable.
 *
 * En lugar de crear "billeteras trampa" propias (que requerirían custodiar
 * fondos y confiar en nosotros), usamos canarios que ya existen y que nadie
 * controla: las direcciones del "Bitcoin Puzzle" de 2015. Sus claves privadas
 * están en rangos pequeños conocidos (2^(n-1)…2^n) y en 2019 su creador gastó
 * 1000 sats de cada una para EXPONER sus claves públicas. Con la clave pública
 * expuesta, Shor necesita muchos menos qubits para una clave de 140 bits que
 * para una de 256: estas caerán antes que cualquier billetera real.
 *
 * Matiz honesto: los rangos pequeños también caen con fuerza bruta clásica
 * (Pollard-kangaroo; el #130 cayó así en 2024). Por eso cada canario lleva el
 * nivel de alarma que implica su caída, mayor cuanto más grande es la clave.
 *
 * Datos verificados contra la cadena el 2026-12-07. Cualquiera puede comprobarlos.
 */
import { DEFAULT_API, type ChainStats } from './exposure.ts';

export interface CanaryDef {
  id: string;
  address: string;
  keyBits: number;
  /** Qué significa que caiga. */
  alarmOnFall: 'info' | 'warning' | 'critical';
}

export const CANARIES: CanaryDef[] = [
  { id: 'puzzle-135', address: '16RGFo6hjq9ym6Pj7N5H7L1NR1rVPJyw2v', keyBits: 135, alarmOnFall: 'info' },
  { id: 'puzzle-140', address: '1QKBaU6WAeycb3DbKbLBkX7vJiaS8r42Xo', keyBits: 140, alarmOnFall: 'warning' },
  { id: 'puzzle-145', address: '19GpszRNUej5yYqxXoLnbZWKew3KdVLkXg', keyBits: 145, alarmOnFall: 'warning' },
  { id: 'puzzle-150', address: '1MUJSJYtGPVGkBCTqGspnxyHahpt5Te8jy', keyBits: 150, alarmOnFall: 'critical' },
  { id: 'puzzle-160', address: '1NBC8uXJy1GiJ6drkiZa1WuKn51ps7EPTv', keyBits: 160, alarmOnFall: 'critical' },
];

export type CanaryState = 'alive' | 'fallen' | 'error';
export type Alert = 'green' | 'yellow' | 'red';

export interface CanaryStatus extends CanaryDef {
  state: CanaryState;
  balanceSats?: number;
  pubkeyExposed?: boolean;
  error?: string;
}

export interface CanaryReport {
  checkedAt: string;
  alert: Alert;
  summary: string;
  canaries: CanaryStatus[];
}

export function evaluate(def: CanaryDef, chain: ChainStats): CanaryStatus {
  const balanceSats = chain.funded_txo_sum - chain.spent_txo_sum;
  return { ...def, state: balanceSats > 0 ? 'alive' : 'fallen', balanceSats, pubkeyExposed: chain.spent_txo_count > 0 };
}

export function summarize(canaries: CanaryStatus[], checkedAt = new Date().toISOString()): CanaryReport {
  const fallen = canaries.filter((c) => c.state === 'fallen');
  const alert: Alert = fallen.some((c) => c.alarmOnFall === 'critical') ? 'red'
    : fallen.some((c) => c.alarmOnFall === 'warning') ? 'yellow' : 'green';
  const alive = canaries.filter((c) => c.state === 'alive').length;
  const summary = {
    green: `Sin señales de ataque cuántico. ${alive} canarios con clave expuesta siguen intactos.`,
    yellow: 'Cayó un canario de clave mediana: puede ser fuerza bruta clásica extrema o un primer ataque cuántico. Revisa las noticias y no reutilices direcciones.',
    red: 'Cayó un canario de clave grande. Trátalo como posible ataque cuántico real: mueve fondos expuestos y activa tus compromisos de rescate.',
  }[alert];
  return { checkedAt, alert, summary, canaries };
}

export async function checkCanaries(api = DEFAULT_API.mainnet, defs = CANARIES): Promise<CanaryReport> {
  const base = api.replace(/\/$/, '');
  const statuses = await Promise.all(
    defs.map(async (def): Promise<CanaryStatus> => {
      try {
        const res = await fetch(`${base}/address/${def.address}`, { signal: AbortSignal.timeout(20000) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as { chain_stats: ChainStats };
        return evaluate(def, data.chain_stats);
      } catch (e) {
        return { ...def, state: 'error', error: (e as Error).message };
      }
    }),
  );
  return summarize(statuses);
}
