/**
 * Prueba desde el lado de BRUNO (receptor) de que Bruno controla N unidades y
 * Ana conserva el resto, sin usar el índice ni la respuesta de Ana:
 *
 *  1. Bitcoin Core: la transferencia existe, está confirmada y paga estas salidas (sats).
 *  2. Índice ord de Bruno: qué unidades de la runa lleva cada salida y si siguen sin gastar.
 *  3. Wallet de Bruno: la salida con sus unidades es suya (ismine).
 *  4. Reto BIP-322: Bruno genera un texto aleatorio; Ana lo firma con la dirección de
 *     la salida que conserva el resto; Bruno verifica la firma con `ord verify`, que
 *     es puramente criptográfico (no consulta índice ni nodo).
 *
 * Todo sale de la infraestructura de Bruno: su bitcoind (que recibe los
 * bloques por P2P y los valida él mismo), su índice ord y su wallet. Lo único
 * que aporta Ana es una firma sobre un reto que ella no elige.
 */
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { promisify } from 'node:util';
import { PARTICIPANTS, TOOL_VERSIONS } from './config.ts';
import { assertRegtest, rpcExactOn, sleep, waitForNodesInSync, walletRpc } from './rpc.ts';
import { btcToSats, signWithAddress } from './runes.ts';

const run = promisify(execFile);

export interface OutputEvidence {
  vout: number;
  address: string | null;
  sats: string;
  runeUnits: string;
  spent: boolean;
}

export interface ReceiverProof {
  rune: string;
  txid: string;
  confirmations: number;
  outputs: OutputEvidence[];
  bruno: { vout: number; units: string; ownedByBrunoWallet: boolean };
  ana: { vout: number; units: string; address: string; challenge: string; signatureValid: boolean };
  totalUnitsInTx: string;
  ok: boolean;
  problems: string[];
}

/** Con rpcExact TODOS los números llegan como texto: los enteros se convierten explícitamente. */
interface RawTx {
  confirmations?: string;
  vout: { n: string; value: string; scriptPubKey: { address?: string; type: string } }[];
}

async function brunoIndexOutput(txid: string, vout: number) {
  const url = `http://127.0.0.1:${PARTICIPANTS.bruno.serverPort}/output/${txid}:${vout}`;
  const res = await fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`El índice de Bruno no responde para ${txid}:${vout} (HTTP ${res.status}). ¿Va retrasado? Ejecuta: npm run activos:estado`);
  return (await res.json()) as { runes?: Record<string, { amount: number | string }>; spent?: boolean };
}

async function waitForBrunoIndex(height: number, timeoutMs = 60000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      const res = await fetch(`http://127.0.0.1:${PARTICIPANTS.bruno.serverPort}/blockheight`, { signal: AbortSignal.timeout(2000) }); // altura, no recuento (/blockcount = altura + 1)
      if (res.ok && Number(await res.text()) >= height) return;
    } catch { /* índice no disponible todavía */ }
    if (Date.now() > deadline) throw new Error(`El índice de Bruno va retrasado respecto a su nodo (altura ${height}). Espera unos segundos y vuelve a verificar.`);
    await sleep(300);
  }
}

/** Verificación BIP-322 local: sólo criptografía, sin índice ni nodo. */
export async function verifyBip322(address: string, text: string, witness: string): Promise<boolean> {
  try {
    await run(TOOL_VERSIONS.ord.exe, ['verify', '--address', address, '--text', text, '--witness', witness], { windowsHide: true, timeout: 30000 });
    return true;
  } catch {
    return false;
  }
}

export async function proveFromReceiver(
  rune: string,
  txid: string,
  expectBruno: bigint,
  expectAna: bigint,
  opts: { syncTimeoutMs?: number } = {},
): Promise<ReceiverProof> {
  await assertRegtest('bruno');
  const problems: string[] = [];
  // Bruno espera a que SU nodo valide el bloque y SU índice alcance a su nodo
  const brunoChain = await waitForNodesInSync(opts.syncTimeoutMs);
  await waitForBrunoIndex(brunoChain.blocks);
  const tx = await rpcExactOn<RawTx>('bruno', 'getrawtransaction', txid, true);
  const confirmations = Number(tx.confirmations ?? '0');
  if (confirmations < 1) problems.push('La transferencia aún no está confirmada en Bitcoin.');

  const outputs: OutputEvidence[] = [];
  for (const o of tx.vout) {
    const n = Number(o.n);
    const idx = await brunoIndexOutput(txid, n);
    const units = idx.runes?.[rune]?.amount;
    outputs.push({
      vout: n,
      address: o.scriptPubKey.address ?? null,
      sats: String(btcToSats(o.value)),
      runeUnits: units === undefined ? '0' : String(BigInt(units)),
      spent: Boolean(idx.spent),
    });
  }
  const total = outputs.reduce((s, o) => s + BigInt(o.runeUnits), 0n);

  const brunoOut = outputs.find((o) => BigInt(o.runeUnits) === expectBruno && !o.spent);
  const anaOut = outputs.find((o) => BigInt(o.runeUnits) === expectAna && !o.spent && o !== brunoOut);
  if (!brunoOut) problems.push(`Ninguna salida sin gastar lleva ${expectBruno} unidades según el índice de Bruno.`);
  if (!anaOut?.address) problems.push(`Ninguna salida sin gastar lleva ${expectAna} unidades según el índice de Bruno.`);

  let owned = false;
  if (brunoOut?.address) {
    const info = await walletRpc<{ ismine: boolean }>('bruno', 'getaddressinfo', brunoOut.address);
    owned = info.ismine === true;
    if (!owned) problems.push('La salida con las unidades de Bruno no pertenece a la wallet de Bruno.');
  }

  // Reto de Bruno → firma de Ana → verificación local de Bruno
  const challenge = `activos/prueba-de-control:${rune}:${txid}:${anaOut?.vout ?? '?'}:${randomBytes(16).toString('hex')}`;
  let signatureValid = false;
  if (anaOut?.address) {
    const witness = await signWithAddress('ana', anaOut.address, challenge);
    signatureValid = await verifyBip322(anaOut.address, challenge, witness);
    if (!signatureValid) problems.push('La firma BIP-322 de Ana sobre el reto no es válida para esa dirección.');
  }
  if (total !== expectBruno + expectAna) problems.push(`La transferencia mueve ${total} unidades, se esperaban ${expectBruno + expectAna}.`);

  return {
    rune,
    txid,
    confirmations,
    outputs,
    bruno: { vout: brunoOut?.vout ?? -1, units: String(expectBruno), ownedByBrunoWallet: owned },
    ana: { vout: anaOut?.vout ?? -1, units: String(expectAna), address: anaOut?.address ?? '', challenge, signatureValid },
    totalUnitsInTx: String(total),
    ok: problems.length === 0,
    problems,
  };
}
