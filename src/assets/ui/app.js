// Interfaz de activos de prueba (regtest). Vanilla JS, sin dependencias externas.
'use strict';

const $ = (id) => document.getElementById(id);

async function api(ruta, cuerpo) {
  const res = await fetch(ruta, cuerpo
    ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(cuerpo) }
    : undefined);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

function mostrar(id, texto, esError) {
  const el = $(id);
  el.textContent = texto;
  el.className = 'resultado' + (esError ? ' fallo' : '');
}

async function cargarEstado() {
  try {
    const e = await api('/api/estado');
    const partes = [];
    partes.push(`bitcoind: ${e.entorno.bitcoin}${e.entorno.chain ? ` (${e.entorno.chain}, ${e.entorno.blocks} bloques)` : ''}`);
    partes.push(`índice de Ana: ${e.entorno.ordAna}`);
    partes.push(`índice de Bruno: ${e.entorno.ordBruno}`);
    const faltan = !e.binarios.bitcoin || !e.binarios.ord;
    partes.push(faltan ? '⚠ faltan binarios: ejecuta "npm run activos:tools" y recarga' : 'binarios listos');
    $('estado').textContent = partes.join(' · ');
  } catch (e) {
    $('estado').textContent = `Sin servidor: ${e.message}`;
  }
}

let envioPendiente = null;

const acciones = {
  async emitir() {
    mostrar('res-emitir', 'Emitiendo (la grabación tarda unos segundos: commit + reveal + minado)…');
    try {
      const r = await api('/api/emitir', { supply: String($('suministro').value) });
      $('activo').value = r.rune;
      $('activo-ver').value = r.rune;
      mostrar('res-emitir',
        `✓ Activo emitido: ${r.rune}${r.repetida ? ' (ya estaba registrado, no se repitió)' : ''}\n` +
        `Grabación: ${r.txids.join(', ')}\nVerifícalo en el paso 3.`);
    } catch (e) { mostrar('res-emitir', `✗ ${e.message}`, true); }
  },

  async preparar() {
    const cuerpo = {
      rune: $('activo').value.trim().toUpperCase(),
      amount: String($('cantidad').value),
      address: $('destino').value.trim(),
    };
    mostrar('res-enviar', 'Revisando…');
    try {
      const r = await api('/api/enviar/preparar', cuerpo);
      if (r.disponible === null) {
        mostrar('res-enviar', `✗ Ana no tiene el activo ${cuerpo.rune} según su índice. ¿Seguro que existe?`, true);
        return;
      }
      if (!r.suficiente) {
        mostrar('res-enviar', `✗ Saldo insuficiente: Ana tiene ${r.disponible} de ${cuerpo.rune} y quieres enviar ${r.cantidad}.`, true);
        return;
      }
      envioPendiente = cuerpo;
      mostrar('res-enviar',
        `Revisa antes de confirmar:\n` +
        `· red: ${r.red}\n· activo: ${r.activo}\n· cantidad: ${r.cantidad}\n` +
        `· destino: ${r.destino}\n· comisión: ${r.comision}\n` +
        `· disponible de Ana: ${r.disponible}`);
      $('confirmar').hidden = false;
    } catch (e) { mostrar('res-enviar', `✗ ${e.message}`, true); }
  },

  async enviar() {
    if (!envioPendiente) return;
    $('confirmar').hidden = true;
    mostrar('res-enviar', 'Enviando…');
    try {
      const r = await api('/api/enviar', envioPendiente);
      if (r.repetida) {
        mostrar('res-enviar', `Este envío ya estaba registrado (no se repite): ${r.txid}`);
      } else {
        mostrar('res-enviar',
          `✓ ${r.estado}\n· txid: ${r.txid}\n· confirmaciones: ${r.confirmaciones}\n` +
          `· comisión real: ${r.comisionSats} sats\nAhora verifica en el paso 3.`);
      }
    } catch (e) { mostrar('res-enviar', `✗ ${e.message}`, true); }
    envioPendiente = null;
  },

  cancelar() {
    envioPendiente = null;
    $('confirmar').hidden = true;
    mostrar('res-enviar', 'Envío cancelado.');
  },

  async verificar() {
    const rune = $('activo-ver').value.trim().toUpperCase();
    mostrar('res-verificar', 'Consultando los índices…');
    try {
      const r = await api(`/api/verificar?rune=${encodeURIComponent(rune)}`);
      if (r.estado === 'sin-nodo') { mostrar('res-verificar', `✗ ${r.detalle}`, true); return; }
      if (r.estado !== 'ok') { mostrar('res-verificar', `⚠ ${r.detalle}`, true); return; }
      mostrar('res-verificar',
        `Según el índice de Ana (${r.fuenteAna}):\n  ${r.ana === null ? 'no ve el activo' : r.ana + ' unidades'}\n` +
        `Según el índice INDEPENDIENTE de Bruno (${r.fuenteBruno}):\n  ${r.bruno === null ? 'no ve el activo' : r.bruno + ' unidades'}`);
    } catch (e) { mostrar('res-verificar', `✗ ${e.message}`, true); }
  },

  async direccion() {
    mostrar('res-direccion', 'Consultando…');
    try {
      const r = await api('/api/direccion?participante=bruno');
      $('destino').value = r.address;
      mostrar('res-direccion', r.address);
    } catch (e) { mostrar('res-direccion', `✗ ${e.message}`, true); }
  },

  async parar() {
    try {
      const r = await api('/api/parar', {});
      $('estado').textContent = r.acciones.length ? r.acciones.join(' · ') : 'El entorno ya estaba parado.';
    } catch (e) { $('estado').textContent = `Error al parar: ${e.message}`; }
  },
};

document.addEventListener('click', (ev) => {
  const accion = ev.target?.dataset?.accion;
  if (accion && acciones[accion]) acciones[accion]().catch((e) => console.error(e));
});

cargarEstado();
