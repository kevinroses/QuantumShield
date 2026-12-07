/**
 * Quantum Risk Scanner: ¿la clave pública de esta dirección ya es visible?
 *
 * Un atacante cuántico (algoritmo de Shor) necesita la CLAVE PÚBLICA, no la
 * dirección. Las direcciones basadas en hash la ocultan hasta el primer gasto;
 * Taproot y P2PK la publican desde el primer depósito.
 *
 * Privacidad: consultar una API pública revela tu dirección a ese servidor.
 * Usa tu propio nodo/mempool (parámetro `api`) si eso te importa.
 */
import { decodeAddress, type AddressType, type Network } from './bitcoin/address.ts';

export type Risk = 'critical' | 'high' | 'low' | 'none' | 'unknown';

export interface ChainStats {
  funded_txo_count: number;
  funded_txo_sum: number;
  spent_txo_count: number;
  spent_txo_sum: number;
  tx_count: number;
}

export interface ExposureReport {
  address: string;
  type: AddressType;
  network: Network;
  balanceSats: number;
  pubkeyExposed: boolean;
  risk: Risk;
  title: string;
  explanation: string;
  advice: string[];
}

export const DEFAULT_API: Record<Network, string> = {
  mainnet: 'https://mempool.space/api',
  testnet: 'https://mempool.space/signet/api',
  regtest: 'http://127.0.0.1:3002/api',
};

const TYPE_NAME: Record<AddressType, string> = {
  p2pkh: 'P2PKH (legacy, 1…)',
  p2sh: 'P2SH (3…)',
  p2wpkh: 'P2WPKH (SegWit nativo, bc1q…)',
  p2wsh: 'P2WSH (multifirma/script SegWit, bc1q… largo)',
  p2tr: 'P2TR (Taproot, bc1p…)',
  'witness-unknown': 'Witness de versión futura',
};

/**
 * Direcciones cuya clave pública se sabe expuesta por fuera de su propio
 * historial (p. ej. salidas P2PK a la misma clave). Ampliable por la comunidad.
 */
export const KNOWN_EXPOSED: Record<string, string> = {
  '1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa': 'Es la clave del bloque génesis: se publicó como salida P2PK en 2009.',
};

const LIMIT_NOTE = 'Límite del análisis: sólo vemos el historial de ESTA dirección. Si la misma clave privada se usó en otra dirección (P2PK, otro formato SegWit, Taproot) o firmaste mensajes con ella, la clave pública ya es conocida.';

/** Clasificación pura (sin red): testeable y reutilizable con cualquier fuente de datos. */
export function classify(address: string, chain: ChainStats, mempool?: ChainStats): ExposureReport {
  const a = decodeAddress(address);
  const funded = chain.funded_txo_sum + (mempool?.funded_txo_sum ?? 0);
  const spent = chain.spent_txo_sum + (mempool?.spent_txo_sum ?? 0);
  const spentCount = chain.spent_txo_count + (mempool?.spent_txo_count ?? 0);
  const balanceSats = funded - spent;
  const used = chain.tx_count + (mempool?.tx_count ?? 0) > 0;
  const base = { address: a.address, type: a.type, network: a.network, balanceSats };
  const typeName = TYPE_NAME[a.type];

  if (a.type === 'witness-unknown')
    return { ...base, pubkeyExposed: false, risk: 'unknown', title: 'Tipo de dirección no reconocido', explanation: `${typeName}: no hay reglas de análisis para este tipo.`, advice: [] };

  if (a.type === 'p2tr') {
    const exposed = used;
    return {
      ...base,
      pubkeyExposed: exposed,
      risk: balanceSats > 0 ? 'critical' : exposed ? 'high' : 'none',
      title: balanceSats > 0 ? 'Clave pública expuesta: fondos vulnerables a un ataque cuántico' : 'Taproot expone la clave desde el primer depósito',
      explanation: `${typeName}: la dirección ES la clave pública (ajustada). Cualquier fondo enviado aquí es atacable con el algoritmo de Shor sin esperar a que lo gastes.`,
      advice: balanceSats > 0
        ? ['Si te preocupa el riesgo cuántico a largo plazo, mueve estos fondos a una dirección P2WPKH (bc1q…) nueva y sin usar.', 'Crea un Compromiso de Rescate Cuántico antes de moverlos (prueba de propiedad sellada en el tiempo).']
        : ['No recibas fondos de largo plazo en direcciones Taproot hasta que Bitcoin adopte firmas poscuánticas.'],
    };
  }

  const knownReason = KNOWN_EXPOSED[a.address];
  const exposed = spentCount > 0 || knownReason !== undefined;
  const scriptBased = a.type === 'p2sh' || a.type === 'p2wsh';
  const what = scriptBased ? 'el script (con las claves públicas que contiene)' : 'la clave pública';

  if (exposed && balanceSats > 0)
    return {
      ...base,
      pubkeyExposed: true,
      risk: 'critical',
      title: knownReason ? 'Clave pública expuesta con saldo' : 'Dirección reutilizada: clave pública expuesta con saldo',
      explanation: `${typeName}: ${knownReason ?? `esta dirección ya gastó fondos, así que quedó publicado para siempre en la blockchain ${what}.`} Aún tiene saldo: un atacante cuántico podría derivar la clave privada con calma.`,
      advice: ['Mueve el saldo a una dirección nueva y sin usar (cambio fresco).', 'Nunca vuelvas a recibir en esta dirección.', 'Crea un Compromiso de Rescate Cuántico antes de moverlos.'],
    };

  if (exposed)
    return {
      ...base,
      pubkeyExposed: true,
      risk: 'high',
      title: 'Clave expuesta, sin saldo',
      explanation: `${typeName}: ${knownReason ?? `ya es público ${what}.`} Hoy no hay fondos en riesgo, pero cualquier depósito futuro aquí nacería vulnerable.`,
      advice: ['No reutilices esta dirección: marca la dirección como "usada" en tu billetera.'],
    };

  if (balanceSats > 0)
    return {
      ...base,
      pubkeyExposed: false,
      risk: 'low',
      title: 'Clave oculta tras un hash: protegida mientras no la gastes',
      explanation: `${typeName}: sólo se conoce el hash (SHA-256 + RIPEMD-160), que el algoritmo de Grover apenas debilita. ${what[0]!.toUpperCase() + what.slice(1)} se revelará en el instante en que gastes; en un futuro con computadoras cuánticas rápidas esa ventana (~10 min en el mempool) sería el punto débil.`,
      advice: [LIMIT_NOTE, 'Mantén la regla de oro: una dirección, un solo uso.', 'Crea un Compromiso de Rescate Cuántico ahora, mientras ECDSA sigue siendo seguro.'],
    };

  return {
    ...base,
    pubkeyExposed: false,
    risk: 'none',
    title: used ? 'Sin saldo y clave oculta' : 'Dirección sin uso',
    explanation: `${typeName}: no hay nada expuesto.`,
    advice: [],
  };
}

export async function scanAddress(address: string, api?: string): Promise<ExposureReport> {
  const a = decodeAddress(address);
  const base = (api ?? DEFAULT_API[a.network]).replace(/\/$/, '');
  const res = await fetch(`${base}/address/${encodeURIComponent(a.address)}`, { signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`La API respondió HTTP ${res.status}`);
  const data = (await res.json()) as { chain_stats: ChainStats; mempool_stats?: ChainStats };
  return classify(a.address, data.chain_stats, data.mempool_stats);
}
