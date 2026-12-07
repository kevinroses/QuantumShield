/**
 * Interfaz web de QuantumShield BTC. 100 % estática: no hay backend.
 * Las llaves se generan y usan sólo en este navegador; nunca se envían.
 * Red: sólo la API pública de bloques (configurable) y los calendarios OpenTimestamps (sólo un hash).
 */
import { scanAddress, DEFAULT_API, type ExposureReport } from '../src/exposure.ts';
import { checkCanaries } from '../src/canary.ts';
import { buildStatement, createCommitment, serializeCommitment, verifyCommitment, type Commitment } from '../src/commitment.ts';
import { deriveKeyPair, entropyToWords, fingerprint, newMasterEntropy, wordsToEntropy, type PQAlgorithm } from '../src/pq.ts';
import { stampDigest } from '../src/ots.ts';
import { sha256 } from '@noble/hashes/sha2.js';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const btc = (sats: number) => `${(sats / 1e8).toLocaleString('es', { minimumFractionDigits: 2, maximumFractionDigits: 8 })} BTC`;

function apiBase(): string | undefined {
  const v = $<HTMLInputElement>('api').value.trim();
  return v || undefined;
}

// ---------- pestañas ----------
for (const tab of document.querySelectorAll<HTMLButtonElement>('[data-tab]')) {
  tab.addEventListener('click', () => {
    for (const t of document.querySelectorAll('[data-tab]')) t.setAttribute('aria-selected', String(t === tab));
    for (const p of document.querySelectorAll<HTMLElement>('.panel')) p.hidden = p.id !== `panel-${tab.dataset.tab}`;
    if (tab.dataset.tab === 'canary') void loadCanary();
  });
}
$<HTMLInputElement>('api').placeholder = DEFAULT_API.mainnet;

// ---------- escáner ----------
const RISK_LABEL = { critical: 'Riesgo crítico', high: 'Riesgo alto', low: 'Riesgo bajo', none: 'Sin riesgo', unknown: 'Desconocido' };

function renderReport(r: ExposureReport) {
  return `<div class="report risk-${r.risk}">
    <div class="badge">${RISK_LABEL[r.risk]}</div>
    <h3>${esc(r.title)}</h3>
    <p class="meta">${esc(r.address)} · saldo ${btc(r.balanceSats)} · clave pública ${r.pubkeyExposed ? '<b>expuesta</b>' : 'oculta'}</p>
    <p>${esc(r.explanation)}</p>
    ${r.advice.length ? `<ul>${r.advice.map((a) => `<li>${esc(a)}</li>`).join('')}</ul>` : ''}
  </div>`;
}

$('scan-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const out = $('scan-out');
  const addresses = $<HTMLTextAreaElement>('scan-input').value.split(/[\s,]+/).filter(Boolean).slice(0, 20);
  if (!addresses.length) return;
  out.innerHTML = '<p class="muted">Consultando la blockchain…</p>';
  const parts = await Promise.all(addresses.map(async (a) => {
    try {
      return renderReport(await scanAddress(a, apiBase()));
    } catch (e) {
      return `<div class="report risk-unknown"><h3>${esc(a)}</h3><p>${esc((e as Error).message)}</p></div>`;
    }
  }));
  out.innerHTML = parts.join('');
});

// ---------- canario ----------
let canaryLoaded = false;
async function loadCanary(force = false) {
  if (canaryLoaded && !force) return;
  canaryLoaded = true;
  const out = $('canary-out');
  out.innerHTML = '<p class="muted">Consultando canarios…</p>';
  try {
    const r = await checkCanaries(apiBase());
    out.innerHTML = `<div class="light light-${r.alert}"><span class="dot"></span><div><b>${{ green: 'VERDE', yellow: 'AMARILLO', red: 'ROJO' }[r.alert]}</b><p>${esc(r.summary)}</p><p class="muted">Comprobado: ${new Date(r.checkedAt).toLocaleString('es')}</p></div></div>
    <table><thead><tr><th>Canario</th><th>Clave</th><th>Estado</th><th>Saldo</th><th>Si cae…</th></tr></thead><tbody>
    ${r.canaries.map((c) => `<tr><td><a href="https://mempool.space/address/${c.address}" target="_blank" rel="noopener noreferrer">${c.id}</a></td>
      <td>${c.keyBits} bits</td>
      <td class="st-${c.state}">${{ alive: 'vivo', fallen: 'caído', error: 'error' }[c.state]}</td>
      <td>${c.balanceSats !== undefined ? btc(c.balanceSats) : esc(c.error ?? '')}</td>
      <td>${{ info: 'esperable (fuerza bruta clásica)', warning: 'advertencia', critical: 'alarma' }[c.alarmOnFall]}</td></tr>`).join('')}
    </tbody></table>`;
  } catch (e) {
    out.innerHTML = `<p class="error">${esc((e as Error).message)}</p>`;
  }
}
$('canary-refresh').addEventListener('click', () => void loadCanary(true));

// ---------- compromiso ----------
let entropy: Uint8Array | undefined;
let statement = '';
const alg = () => $<HTMLSelectElement>('alg').value as PQAlgorithm;

$('gen').addEventListener('click', () => {
  entropy = newMasterEntropy();
  $<HTMLTextAreaElement>('words').value = entropyToWords(entropy);
  $('words-note').hidden = false;
  showFingerprint();
});
$('words').addEventListener('input', () => {
  try {
    entropy = wordsToEntropy($<HTMLTextAreaElement>('words').value);
    showFingerprint();
  } catch {
    entropy = undefined;
    $('fp').textContent = '';
  }
});
$('alg').addEventListener('change', showFingerprint);
function showFingerprint() {
  if (entropy) $('fp').textContent = `Huella de tu llave pública ${alg()}: ${fingerprint(deriveKeyPair(entropy, alg()).publicKey)}`;
}

$('make-statement').addEventListener('click', () => {
  const err = $('commit-err');
  err.textContent = '';
  try {
    if (!entropy) throw new Error('Primero genera o escribe tu frase poscuántica de 24 palabras.');
    statement = buildStatement($<HTMLInputElement>('commit-addr').value.trim(), deriveKeyPair(entropy, alg()));
    $('statement').textContent = statement;
    $('step2').hidden = false;
  } catch (e) {
    err.textContent = (e as Error).message;
  }
});
$('copy-statement').addEventListener('click', () => void navigator.clipboard.writeText(statement));

function download(name: string, data: Uint8Array, type: string) {
  const url = URL.createObjectURL(new Blob([data as BlobPart], { type }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

$('finish').addEventListener('click', async () => {
  const err = $('commit-err');
  const out = $('commit-out');
  err.textContent = '';
  try {
    if (!entropy) throw new Error('Falta la frase poscuántica.');
    const c = createCommitment(statement, $<HTMLTextAreaElement>('btc-sig').value, deriveKeyPair(entropy, alg()));
    const bytes = serializeCommitment(c);
    const name = `qrc-${c.statement.split('\n')[1]!.slice(9, 21)}.json`;
    download(name, bytes, 'application/json');
    out.innerHTML = '<p class="ok">✓ Compromiso creado y verificado. Sellando en Bitcoin…</p>';
    try {
      const s = await stampDigest(sha256(bytes));
      download(`${name}.ots`, s.ots, 'application/octet-stream');
      out.innerHTML = `<p class="ok">✓ Listo. Descargaste <b>${name}</b> y <b>${name}.ots</b> (sellado en ${s.calendars.length} calendarios; se ancla en Bitcoin en ~1-6 h).</p><p class="warn">Guarda ambos archivos en privado: contienen la clave pública de tu dirección.</p>`;
    } catch (e) {
      out.innerHTML += `<p class="warn">No se pudo sellar desde el navegador (${esc((e as Error).message)}). Usa <code>qshield stamp ${name}</code> o <a href="https://opentimestamps.org" target="_blank" rel="noopener noreferrer">opentimestamps.org</a>.</p>`;
    }
  } catch (e) {
    err.textContent = (e as Error).message;
  }
});

// ---------- verificar ----------
$<HTMLInputElement>('verify-file').addEventListener('change', async (ev) => {
  const out = $('verify-out');
  const file = (ev.target as HTMLInputElement).files?.[0];
  if (!file) return;
  try {
    const r = verifyCommitment(JSON.parse(await file.text()) as Commitment);
    out.innerHTML = r.valid
      ? `<div class="report risk-none"><div class="badge">Válido</div><h3>Compromiso auténtico</h3><p class="meta">${esc(r.fields!.address)} · ${esc(r.fields!.pqAlgorithm)} · declarado ${esc(r.fields!.created)}</p><p>Ambas firmas (Bitcoin y poscuántica) son correctas. La fecha real la prueba el archivo .ots.</p></div>`
      : `<div class="report risk-critical"><div class="badge">Inválido</div><ul>${r.errors.map((e) => `<li>${esc(e)}</li>`).join('')}</ul></div>`;
  } catch (e) {
    out.innerHTML = `<p class="error">${esc((e as Error).message)}</p>`;
  }
});
