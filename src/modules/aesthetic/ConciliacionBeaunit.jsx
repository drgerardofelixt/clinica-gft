import { useState } from 'react';
import { supabase } from '../../supabase';

// ── Conciliación con el reporte de comisiones de BEAUNIT (PDF) ──
// Sube el PDF que te manda la clínica; la app extrae los renglones (fecha, paciente, monto)
// y los compara contra lo que tienes en procedimientos_esteticos del mismo mes. Además
// permite dar de alta automáticamente los procedimientos que te falten.
// Todo ocurre en tu navegador: el PDF no se sube a ningún servidor.

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const money = n => '$' + Math.round(n).toLocaleString('es-MX');
const num = s => Number(String(s).replace(/,/g, ''));
const isoDe = f => { const [d, m, y] = f.split('/'); return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`; };
const fmtDia = iso => { if (!iso) return ''; const [, mm, dd] = iso.split('-'); return `${dd}/${mm}`; };

// Comparación de nombres tolerante a abreviaturas y erratas (García/Gracia, apellidos truncados).
const norm = s => String(s || '').toUpperCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Z ]/g, ' ').replace(/\s+/g, ' ').trim();
const toks = s => norm(s).split(' ').filter(t => t.length > 2);
const simToken = (a, b) => {
  if (a === b) return true;
  const [s, l] = a.length <= b.length ? [a, b] : [b, a];
  if (l.length - s.length <= 2 && l.startsWith(s) && s.length >= 4) return true;            // prefijo (truncado)
  if (a.length === b.length && a.length >= 5 && [...a].sort().join('') === [...b].sort().join('')) return true; // transposición (García/Gracia)
  return false;
};
const mismaPersona = (a, b) => {
  const ta = toks(a), tb = toks(b); if (!ta.length || !tb.length) return false;
  const [short, long] = ta.length <= tb.length ? [ta, tb] : [tb, ta];
  let hit = 0; short.forEach(t => { if (long.some(u => simToken(t, u))) hit++; });
  return hit >= 2 && hit >= short.length - 1;
};

// Renglón Beaunit: fecha  nombre  Categoria  Dr. Felix  código  TOTAL  cremasCom  medicosCom  cabinasCom
const RE = /(\d{1,2}\/\d{1,2}\/\d{4})\s+(.+?)\s+(Medicos|Cabinas|Cremas)\s+Dr\.?\s*Felix\s+(\S+)\s+\$([\d,]+\.\d{2})\s+\$([\d,]+\.\d{2})\s+\$([\d,]+\.\d{2})\s+\$([\d,]+\.\d{2})/gi;

// pdf.js se carga bajo demanda (no infla la carga inicial de la app).
let _pdfjs = null;
async function getPdfjs() {
  if (_pdfjs) return _pdfjs;
  const lib = await import('pdfjs-dist');
  const workerUrl = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
  lib.GlobalWorkerOptions.workerSrc = workerUrl;
  _pdfjs = lib;
  return lib;
}

export async function parsearPDF(file) {
  const pdfjs = await getPdfjs();
  const buf = new Uint8Array(await file.arrayBuffer());
  const doc = await pdfjs.getDocument({ data: buf }).promise;
  let texto = '';
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const tc = await page.getTextContent();
    texto += ' ' + tc.items.map(it => it.str).join(' ');
  }
  texto = texto.replace(/\s+/g, ' ');
  const rows = []; let mm; RE.lastIndex = 0;
  while ((mm = RE.exec(texto)) !== null) {
    rows.push({ fecha: isoDe(mm[1]), px: mm[2].trim(), cod: mm[4], total: num(mm[5]), comMed: num(mm[7]) });
  }
  return rows;
}

const cercaEnFecha = (a, b) => Math.abs(new Date(a) - new Date(b)) <= 3 * 864e5;

export function construir(beau, app, mes, pacientes) {
  const beauVentas = beau.reduce((a, r) => a + r.total, 0);
  const beauFact = beau.filter(r => r.total > 0).length;
  const appVentas = app.reduce((a, r) => a + r.precio, 0);

  const personas = [];
  const addP = nombre => { let p = personas.find(x => mismaPersona(x.nombre, nombre)); if (!p) { p = { nombre, beau: 0, app: 0 }; personas.push(p); } return p; };
  beau.forEach(r => { addP(r.px).beau += r.total; });
  app.forEach(r => { addP(r.nombre).app += r.precio; });
  personas.sort((a, b) => (b.beau + b.app) - (a.beau + a.app));

  const faltan = beau.filter(r => r.total > 0)
    .filter(r => !app.some(a => mismaPersona(a.nombre, r.px) && cercaEnFecha(a.fecha, r.fecha)))
    .map(r => {
      const pac = pacientes.find(p => mismaPersona(p.nombre, r.px));
      return {
        ...r,
        pacienteId: pac?.id || null,
        pacienteNombre: pac?.nombre || null,
        yaTieneMes: app.some(a => mismaPersona(a.nombre, r.px)), // ya tiene procedimientos ese mes → posible dif de fecha/monto
      };
    });
  const extra = app.filter(a => !beau.some(r => mismaPersona(r.px, a.nombre) && cercaEnFecha(a.fecha, r.fecha)));

  return { mes, beauVentas, beauFact, nBeau: beau.length, appVentas, nApp: app.length, personas, faltan, extra };
}

function mesRango(mes) {
  const [yy, mm] = mes.split('-').map(Number);
  const ini = `${mes}-01`;
  const fin = mm === 12 ? `${yy + 1}-01-01` : `${yy}-${String(mm + 1).padStart(2, '0')}-01`;
  return { ini, fin };
}

async function fetchApp(mes, pacientes) {
  const { ini, fin } = mesRango(mes);
  const { data, error } = await supabase
    .from('procedimientos_esteticos')
    .select('fecha_procedimiento, precio_cobrado_mxn, paciente_id')
    .gte('fecha_procedimiento', ini).lt('fecha_procedimiento', fin);
  if (error) throw error;
  const nombreDe = id => (pacientes.find(p => p.id === id)?.nombre) || '(sin nombre)';
  return (data || []).map(p => ({ fecha: (p.fecha_procedimiento || '').slice(0, 10), nombre: nombreDe(p.paciente_id), precio: Number(p.precio_cobrado_mxn) || 0 }));
}

const ConciliacionBeaunit = ({ pacientes = [], onCambio }) => {
  const [estado, setEstado] = useState('idle'); // idle | leyendo | listo | error
  const [error, setError] = useState('');
  const [rep, setRep] = useState(null);
  const [beau, setBeau] = useState(null);
  const [nombreArchivo, setNombreArchivo] = useState('');
  const [sel, setSel] = useState(() => new Set());   // índices de faltan seleccionados para alta
  const [agregando, setAgregando] = useState(false);
  const [aviso, setAviso] = useState('');

  const aplicar = (beauRows, mes) => {
    return fetchApp(mes, pacientes).then(app => {
      const r = construir(beauRows, app, mes, pacientes);
      setRep(r);
      // Preselección: los que tienen paciente y NO tienen ya procedimientos ese mes (altas limpias).
      const pre = new Set();
      r.faltan.forEach((f, i) => { if (f.pacienteId && !f.yaTieneMes) pre.add(i); });
      setSel(pre);
      return r;
    });
  };

  const onFile = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setNombreArchivo(file.name); setEstado('leyendo'); setError(''); setRep(null); setAviso('');
    try {
      const rows = await parsearPDF(file);
      if (!rows.length) throw new Error('No reconocí renglones de comisiones en el PDF. Asegúrate de subir el reporte de comisiones de Beaunit (el que trae Fecha, PX y montos).');
      const cuenta = {}; rows.forEach(r => { const k = r.fecha.slice(0, 7); cuenta[k] = (cuenta[k] || 0) + 1; });
      const mes = Object.entries(cuenta).sort((a, b) => b[1] - a[1])[0][0];
      setBeau(rows);
      await aplicar(rows, mes);
      setEstado('listo');
    } catch (err) {
      console.error('ConciliacionBeaunit:', err);
      setError(err.message || String(err));
      setEstado('error');
    }
    e.target.value = '';
  };

  const toggle = (i) => setSel(prev => { const n = new Set(prev); n.has(i) ? n.delete(i) : n.add(i); return n; });

  const agregarSeleccionados = async () => {
    if (!rep || !beau) return;
    const elegidos = rep.faltan.filter((f, i) => sel.has(i) && f.pacienteId);
    if (!elegidos.length) { setAviso('Selecciona al menos un procedimiento con paciente identificado.'); return; }
    const total = elegidos.reduce((a, f) => a + f.total, 0);
    if (!window.confirm(`Se crearán ${elegidos.length} procedimiento(s) por ${money(total)} en los expedientes correspondientes.\n\nPodrás editar cada uno después para completar los detalles. ¿Continuar?`)) return;
    setAgregando(true); setAviso('');
    try {
      const filas = elegidos.map(f => ({
        paciente_id: f.pacienteId,
        fecha_procedimiento: f.fecha,
        tipo_procedimiento: 'Importado de Beaunit' + (f.cod && f.cod !== 'Ninguno' ? ` · ${f.cod}` : ''),
        precio_cobrado_mxn: f.total,
        consulta_cobrada: false,
        estado: 'completado',
        notas_pre: 'Alta automática desde el reporte de comisiones de Beaunit. Completa los detalles del procedimiento.',
      }));
      const { error: err } = await supabase.from('procedimientos_esteticos').insert(filas);
      if (err) throw err;
      await aplicar(beau, rep.mes);      // re-concilia: los agregados ya no saldrán como faltantes
      setAviso(`✓ Se agregaron ${elegidos.length} procedimiento(s). Ya aparecen en tus ingresos.`);
      onCambio && onCambio();
    } catch (err) {
      console.error('alta Beaunit:', err);
      setAviso('⚠️ No se pudieron agregar: ' + (err.message || err));
    } finally {
      setAgregando(false);
    }
  };

  const mesLabel = rep ? `${MESES[Number(rep.mes.slice(5, 7)) - 1]} ${rep.mes.slice(0, 4)}` : '';
  const dif = rep ? rep.beauVentas - rep.appVentas : 0;
  const nSel = rep ? rep.faltan.filter((f, i) => sel.has(i) && f.pacienteId).length : 0;

  const Num = ({ v, l, c }) => (
    <div style={{ textAlign: 'center' }}>
      <div style={{ fontSize: 20, fontWeight: 800, fontFamily: 'var(--gft-font-data)', color: c || 'var(--gft-text)' }}>{v}</div>
      <div style={{ fontSize: 10, color: 'var(--gft-text-muted)', textTransform: 'uppercase', letterSpacing: '.04em', marginTop: 2 }}>{l}</div>
    </div>
  );

  return (
    <div className="gft-card" style={{ padding: '14px 16px' }}>
      <div style={{ fontWeight: 800, fontSize: 14, color: 'var(--gft-text)', marginBottom: 6 }}>📑 Conciliación con Beaunit</div>
      <div style={{ fontSize: 12, color: 'var(--gft-text-muted)', marginBottom: 10 }}>
        Sube el PDF de comisiones que te manda la clínica. La app lo compara con tus procedimientos registrados, te dice qué falta capturar y te deja agregarlo con un clic. El archivo no sale de tu dispositivo.
      </div>

      <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
        <span className="gft-btn gft-btn--secondary gft-btn--sm">📎 Subir PDF de Beaunit</span>
        <input type="file" accept="application/pdf,.pdf" onChange={onFile} style={{ display: 'none' }} />
        {nombreArchivo && <span style={{ fontSize: 11, color: 'var(--gft-text-muted)' }}>{nombreArchivo}</span>}
      </label>

      {estado === 'leyendo' && <div style={{ marginTop: 12, fontSize: 13, color: 'var(--gft-text-muted)' }}>Leyendo PDF…</div>}
      {estado === 'error' && <div style={{ marginTop: 12, fontSize: 13, color: 'var(--gft-danger)', background: 'var(--gft-surface2)', padding: 10, borderRadius: 8 }}>⚠️ {error}</div>}

      {estado === 'listo' && rep && (
        <div style={{ marginTop: 14 }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--gft-text-2)', marginBottom: 10, textTransform: 'capitalize' }}>{mesLabel}</div>

          {/* Totales */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 10, marginBottom: 6 }}>
            <Num v={money(rep.beauVentas)} l={`Beaunit · ${rep.beauFact} cobrados`} />
            <Num v={money(rep.appVentas)} l={`App · ${rep.nApp} registrados`} c="var(--gft-accent)" />
            <Num v={(dif === 0 ? '—' : money(dif))} l="Diferencia" c={dif > 0 ? 'var(--gft-warning)' : dif < 0 ? 'var(--gft-danger)' : 'var(--gft-success)'} />
          </div>
          <div style={{ fontSize: 11, color: 'var(--gft-text-muted)', textAlign: 'center', marginBottom: 12 }}>
            Comisión 20% — Beaunit {money(rep.beauVentas * 0.2)} · App {money(rep.appVentas * 0.2)}
            {dif !== 0 && <> · diferencia {money(Math.abs(dif) * 0.2)}</>}
          </div>

          {/* Faltan en la app — con alta automática */}
          {rep.faltan.length > 0 && (
            <div style={{ borderTop: '1px solid var(--gft-border)', paddingTop: 10, marginBottom: 10 }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--gft-danger)', marginBottom: 6 }}>Cobrado en Beaunit pero SIN registro en tu app ({rep.faltan.length}):</div>
              {rep.faltan.map((r, i) => {
                const puede = !!r.pacienteId;
                return (
                  <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 0', fontSize: 12.5, borderBottom: '1px solid var(--gft-border)' }}>
                    <input type="checkbox" checked={sel.has(i)} disabled={!puede} onChange={() => toggle(i)} style={{ width: 16, height: 16, cursor: puede ? 'pointer' : 'not-allowed' }} />
                    <span style={{ fontFamily: 'var(--gft-font-data)', color: 'var(--gft-text-muted)', minWidth: 42 }}>{fmtDia(r.fecha)}</span>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ color: 'var(--gft-text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.px}</div>
                      {!puede && <div style={{ fontSize: 10.5, color: 'var(--gft-danger)' }}>no encontré este paciente en la app — créalo primero</div>}
                      {puede && r.yaTieneMes && <div style={{ fontSize: 10.5, color: 'var(--gft-warning)' }}>ya tiene procedimientos este mes · revisa que no sea diferencia de fecha/monto</div>}
                      {puede && !r.yaTieneMes && r.pacienteNombre && norm(r.pacienteNombre) !== norm(r.px) && <div style={{ fontSize: 10.5, color: 'var(--gft-text-muted)' }}>→ {r.pacienteNombre}</div>}
                    </div>
                    <span style={{ fontFamily: 'var(--gft-font-data)', fontWeight: 700, color: 'var(--gft-text)' }}>{money(r.total)}</span>
                  </div>
                );
              })}
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginTop: 10, flexWrap: 'wrap' }}>
                <div style={{ fontSize: 11, color: 'var(--gft-text-muted)' }}>Se preseleccionan los que no tienen registros ese mes. Revisa los marcados en naranja.</div>
                <button className="gft-btn gft-btn--primary gft-btn--sm" disabled={agregando || nSel === 0} onClick={agregarSeleccionados}
                  style={(agregando || nSel === 0) ? { opacity: .5, cursor: 'default' } : {}}>
                  {agregando ? 'Agregando…' : `Agregar ${nSel} seleccionado(s)`}
                </button>
              </div>
            </div>
          )}

          {aviso && <div style={{ fontSize: 12.5, color: aviso.startsWith('✓') ? 'var(--gft-success)' : 'var(--gft-danger)', padding: '8px 0' }}>{aviso}</div>}

          {/* Extra en la app */}
          {rep.extra.length > 0 && (
            <div style={{ borderTop: '1px solid var(--gft-border)', paddingTop: 10, marginBottom: 10 }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--gft-warning)', marginBottom: 6 }}>En tu app pero NO en el reporte de Beaunit ({rep.extra.length}):</div>
              {rep.extra.map((a, i) => (
                <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '5px 0', fontSize: 12.5, borderBottom: '1px solid var(--gft-border)' }}>
                  <span style={{ fontFamily: 'var(--gft-font-data)', color: 'var(--gft-text-muted)', minWidth: 42 }}>{fmtDia(a.fecha)}</span>
                  <span style={{ color: 'var(--gft-text)', flex: 1 }}>{a.nombre}</span>
                  <span style={{ fontFamily: 'var(--gft-font-data)', fontWeight: 700, color: 'var(--gft-text)' }}>{money(a.precio)}</span>
                </div>
              ))}
            </div>
          )}

          {/* Por paciente */}
          <details style={{ borderTop: '1px solid var(--gft-border)', paddingTop: 10 }}>
            <summary style={{ cursor: 'pointer', fontSize: 12, fontWeight: 700, color: 'var(--gft-text-2)' }}>Ver detalle por paciente ({rep.personas.length})</summary>
            <div style={{ marginTop: 8 }}>
              <div style={{ display: 'flex', fontSize: 10.5, color: 'var(--gft-text-muted)', fontWeight: 700, textTransform: 'uppercase', padding: '4px 0' }}>
                <span style={{ flex: 1 }}>Paciente</span><span style={{ width: 80, textAlign: 'right' }}>Beaunit</span><span style={{ width: 80, textAlign: 'right' }}>App</span><span style={{ width: 70, textAlign: 'right' }}>Dif</span>
              </div>
              {rep.personas.map((p, i) => {
                const d = p.beau - p.app;
                return (
                  <div key={i} style={{ display: 'flex', fontSize: 12.5, padding: '5px 0', borderTop: '1px solid var(--gft-border)', alignItems: 'center' }}>
                    <span style={{ flex: 1, color: 'var(--gft-text)' }}>{p.nombre}</span>
                    <span style={{ width: 80, textAlign: 'right', fontFamily: 'var(--gft-font-data)', color: 'var(--gft-text-muted)' }}>{money(p.beau)}</span>
                    <span style={{ width: 80, textAlign: 'right', fontFamily: 'var(--gft-font-data)', color: 'var(--gft-text-muted)' }}>{money(p.app)}</span>
                    <span style={{ width: 70, textAlign: 'right', fontFamily: 'var(--gft-font-data)', fontWeight: 700, color: Math.abs(d) > 1 ? 'var(--gft-danger)' : 'var(--gft-success)' }}>{d === 0 ? '—' : money(d)}</span>
                  </div>
                );
              })}
            </div>
          </details>
        </div>
      )}
    </div>
  );
};

export default ConciliacionBeaunit;
