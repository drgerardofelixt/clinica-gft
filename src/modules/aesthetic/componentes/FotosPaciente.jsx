import { useState, useEffect, useRef, useCallback } from 'react';
import { supabase } from '../../../supabase';

// Sistema ÚNICO de fotos del paciente. No hay fotos "de inicio" vs "de seguimiento"
// como cosas distintas: toda foto se toma igual (se le pone su ÁNGULO al tomarla) y
// se guarda en la misma tabla `fotos_estetica`. Lo único que cambia es la FECHA de la
// toma, que agrupa las fotos por sesión (la fecha más antigua = "Inicio").

const ANGULOS = [
  'Frontal', 'Perfil derecho', 'Perfil izquierdo', '3/4 derecho', '3/4 izquierdo',
  'Frente / entrecejo', 'Zona periocular (ojos)', 'Nariz', 'Surcos nasogenianos',
  'Labios / peribucal', 'Mentón', 'Línea mandibular', 'Cuello / submentón (papada)',
  'Escote', 'Pómulos', 'Manos', 'Cuerpo completo', 'Otro (especificar)',
];

// Fotos de inicio ya subidas (modelo viejo por columnas), por si aún no se migran.
const STD_COLS = [
  ['foto_frontal_url', 'Frontal'],
  ['foto_perfil_d_url', 'Perfil derecho'],
  ['foto_perfil_i_url', 'Perfil izquierdo'],
  ['foto_3cuartos_d_url', '3/4 derecho'],
  ['foto_3cuartos_i_url', '3/4 izquierdo'],
];

const hoyISO = () => new Date().toISOString().split('T')[0];
const diaISO = (d) => { try { return new Date(d).toISOString().split('T')[0]; } catch { return String(d || '').split('T')[0]; } };
const fmtFecha = (f) => { if (!f) return ''; try { return new Date(f + 'T00:00:00').toLocaleDateString('es-MX', { day: 'numeric', month: 'long', year: 'numeric' }); } catch { return f; } };

const FotosPaciente = ({ pacienteId, onCambio = () => {} }) => {
  const [fotos, setFotos] = useState([]);
  const [legacy, setLegacy] = useState([]); // fotos de inicio sin migrar (solo lectura)
  const [fecha, setFecha] = useState(hoyISO());
  const [menu, setMenu] = useState(false);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState(null);
  const [editId, setEditId] = useState(null);
  const [editAngulo, setEditAngulo] = useState('');
  const [editFecha, setEditFecha] = useState('');
  const inputRef = useRef(null);
  const pend = useRef(null);

  const cargar = useCallback(async () => {
    try {
      setError(null);
      const { data, error: err } = await supabase
        .from('fotos_estetica')
        .select('*')
        .eq('paciente_id', pacienteId)
        .order('fecha', { ascending: true })
        .order('created_at', { ascending: true });
      if (err) throw err;
      setFotos(data || []);

      // Fotos de inicio del modelo viejo (consultas_iniciales_estetica, por columnas):
      // se muestran SIEMPRE junto a las demás (no solo cuando no hay nada migrado), en
      // solo lectura, para que TODAS las fotos del paciente estén en el mismo lugar. Se
      // omiten las que ya estén migradas (misma URL ya presente en fotos_estetica).
      const urlsMigradas = new Set((data || []).map((f) => f.url));
      const { data: cons } = await supabase
        .from('consultas_iniciales_estetica')
        .select('created_at, foto_frontal_url, foto_perfil_d_url, foto_perfil_i_url, foto_3cuartos_d_url, foto_3cuartos_i_url')
        .eq('paciente_id', pacienteId)
        .order('created_at', { ascending: true });
      const leg = [];
      (cons || []).forEach((row) => STD_COLS.forEach(([col, ang]) => {
        if (row[col] && !urlsMigradas.has(row[col])) {
          leg.push({ id: 'leg-' + col + '-' + row.created_at, angulo: ang, url: row[col], fecha: diaISO(row.created_at), legacy: true });
        }
      }));

      // Fotos de los PROCEDIMIENTOS (foto_pre_url / foto_post_url en procedimientos_esteticos):
      // también se muestran aquí (solo lectura) para que TODAS las fotos del paciente estén juntas.
      const { data: procs } = await supabase
        .from('procedimientos_esteticos')
        .select('id, tipo_procedimiento, fecha_procedimiento, foto_pre_url, foto_post_url')
        .eq('paciente_id', pacienteId)
        .order('fecha_procedimiento', { ascending: true });
      (procs || []).forEach((p) => {
        const tp = p.tipo_procedimiento ? ` · ${p.tipo_procedimiento}` : '';
        if (p.foto_pre_url && !urlsMigradas.has(p.foto_pre_url)) {
          leg.push({ id: 'proc-pre-' + p.id, angulo: `Antes${tp}`, url: p.foto_pre_url, fecha: diaISO(p.fecha_procedimiento), legacy: true });
        }
        if (p.foto_post_url && !urlsMigradas.has(p.foto_post_url)) {
          leg.push({ id: 'proc-post-' + p.id, angulo: `Después${tp}`, url: p.foto_post_url, fecha: diaISO(p.fecha_procedimiento), legacy: true });
        }
      });
      setLegacy(leg);
    } catch (e) {
      console.warn('No se pudieron cargar fotos:', e.message || e);
      setFotos([]);
    }
  }, [pacienteId]);

  useEffect(() => { if (pacienteId) cargar(); }, [pacienteId, cargar]);

  const elegirAngulo = (angulo) => {
    setMenu(false);
    let etiqueta = angulo;
    if (angulo === 'Otro (especificar)') {
      const txt = window.prompt('¿Qué ángulo o zona es esta foto?');
      if (!txt || !txt.trim()) return;
      etiqueta = txt.trim();
    }
    pend.current = etiqueta;
    if (inputRef.current) { inputRef.current.value = ''; inputRef.current.click(); }
  };

  const onArchivo = async (e) => {
    const archivo = e.target.files?.[0];
    const angulo = pend.current;
    if (!archivo || !angulo) return;
    try {
      setError(null);
      setCargando(true);
      const slug = angulo.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || 'foto';
      const ruta = `fotos-estetica/${pacienteId}/${slug}_${Date.now()}.jpg`;
      const { error: errSub } = await supabase.storage.from('clinica-gft-storage').upload(ruta, archivo, { cacheControl: '3600', upsert: true });
      if (errSub) throw errSub;
      const { data: urlData } = supabase.storage.from('clinica-gft-storage').getPublicUrl(ruta);
      const { error: errIns } = await supabase.from('fotos_estetica').insert({
        paciente_id: pacienteId, angulo, url: urlData.publicUrl, fecha: fecha || hoyISO(),
      });
      if (errIns) throw errIns;
      pend.current = null;
      await cargar();
      onCambio();
    } catch (err) {
      console.error('Error subiendo foto:', err);
      setError(err.message || 'No se pudo subir la foto.');
    } finally {
      setCargando(false);
    }
  };

  const abrirEdicion = (f) => { setEditId(f.id); setEditAngulo(f.angulo); setEditFecha(f.fecha); };
  const guardarEdicion = async () => {
    try {
      const { error: err } = await supabase.from('fotos_estetica')
        .update({ angulo: editAngulo.trim() || 'Sin ángulo', fecha: editFecha || hoyISO() })
        .eq('id', editId);
      if (err) throw err;
      setEditId(null);
      await cargar();
      onCambio();
    } catch (e) { setError('No se pudo guardar el cambio: ' + (e.message || e)); }
  };

  const eliminar = async (f) => {
    if (!window.confirm('¿Eliminar esta foto?')) return;
    try {
      const { error: err } = await supabase.from('fotos_estetica').delete().eq('id', f.id);
      if (err) throw err;
      await cargar();
      onCambio();
    } catch (e) { setError('No se pudo eliminar: ' + (e.message || e)); }
  };

  // Agrupar por fecha -> sesión. La fecha más antigua se rotula "Inicio".
  const todas = [...fotos, ...legacy];
  const dias = [...new Set(todas.map((f) => f.fecha))].sort();
  const grupos = dias.map((d, i) => ({
    fecha: d,
    label: i === 0 ? 'Inicio' : 'Seguimiento',
    fotos: todas.filter((f) => f.fecha === d),
  })).reverse(); // mostrar la sesión más reciente primero

  return (
    <div style={{ color: '#1a1a1a' }}>
      {/* BARRA: fecha de la toma + agregar */}
      <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 12, marginBottom: 12, flexWrap: 'wrap' }}>
        <div>
          <label style={{ fontSize: 11, fontWeight: 700, color: '#475569', display: 'block', marginBottom: 4 }}>Fecha de la toma</label>
          <input type="date" value={fecha} max={hoyISO()} onChange={(e) => setFecha(e.target.value)}
            style={{ border: '1px solid #cbd5e1', borderRadius: 8, padding: '7px 10px', fontSize: 13, color: '#1a1a1a' }} />
        </div>
        <div style={{ position: 'relative' }}>
          <button onClick={() => setMenu((v) => !v)} disabled={cargando}
            style={{ padding: '10px 16px', background: cargando ? '#cbd5e1' : '#0066cc', color: '#fff', border: 'none', borderRadius: 8, cursor: cargando ? 'not-allowed' : 'pointer', fontSize: 14, fontWeight: 700 }}>
            {cargando ? 'Subiendo…' : '➕ Agregar foto'}
          </button>
          {menu && (
            <>
              <div onClick={() => setMenu(false)} style={{ position: 'fixed', inset: 0, zIndex: 40 }} />
              <div style={{ position: 'absolute', right: 0, top: '110%', zIndex: 41, background: '#fff', border: '1px solid #e2e8f0', borderRadius: 10, boxShadow: '0 8px 24px rgba(0,0,0,0.15)', padding: 6, width: 250, maxHeight: 330, overflowY: 'auto' }}>
                <div style={{ fontSize: 11, color: '#94a3b8', padding: '4px 10px 6px' }}>¿Qué ángulo es esta foto?</div>
                {ANGULOS.map((a) => (
                  <button key={a} onClick={() => elegirAngulo(a)}
                    style={{ display: 'block', width: '100%', textAlign: 'left', padding: '9px 10px', background: 'none', border: 'none', borderRadius: 6, cursor: 'pointer', fontSize: 13, color: '#1a1a1a' }}
                    onMouseEnter={(e) => (e.currentTarget.style.background = '#f1f5f9')}
                    onMouseLeave={(e) => (e.currentTarget.style.background = 'none')}>
                    {a}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      </div>

      <input ref={inputRef} type="file" accept="image/jpeg,image/png,image/webp" onChange={onArchivo} style={{ display: 'none' }} />

      {error && <div style={{ background: '#fee', color: '#c00', padding: 10, borderRadius: 8, marginBottom: 10, fontSize: 13 }}>⚠️ {error}</div>}

      {legacy.length > 0 && (
        <div style={{ background: '#fffbeb', border: '1px solid #fde68a', color: '#92400e', padding: 10, borderRadius: 8, marginBottom: 12, fontSize: 12.5 }}>
          Hay {legacy.length} foto(s) del formato anterior (fotos de inicio y de procedimientos), mostradas aquí en solo lectura junto con las demás. Para poder renombrarles el ángulo o editarlas, corre la migración que te pasé.
        </div>
      )}

      {grupos.length === 0 ? (
        <div style={{ fontSize: 13, color: '#94a3b8', padding: '8px 0' }}>
          Aún no hay fotos. Elige la fecha, toca "Agregar foto" y asígnale su ángulo.
        </div>
      ) : (
        grupos.map((g) => (
          <div key={g.fecha} style={{ marginBottom: 18 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
              <span style={{ fontSize: 12, fontWeight: 800, color: g.label === 'Inicio' ? '#0066cc' : '#334155', textTransform: 'uppercase', letterSpacing: 0.5 }}>{g.label}</span>
              <span style={{ fontSize: 12, color: '#64748b' }}>· {fmtFecha(g.fecha)} · {g.fotos.length} foto(s)</span>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 10 }}>
              {g.fotos.map((f) => (
                <div key={f.id} style={{ border: '1px solid #e5e7eb', borderRadius: 8, overflow: 'hidden', background: '#fafafa' }}>
                  <a href={f.url} target="_blank" rel="noreferrer" style={{ display: 'block', height: 130, background: '#fff' }}>
                    <img src={f.url} alt={f.angulo} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                  </a>
                  {editId === f.id ? (
                    <div style={{ padding: 8 }}>
                      <input list="angulos-lista" value={editAngulo} onChange={(e) => setEditAngulo(e.target.value)}
                        style={{ width: '100%', boxSizing: 'border-box', border: '1px solid #cbd5e1', borderRadius: 6, padding: '6px 8px', fontSize: 12, marginBottom: 6 }} />
                      <input type="date" value={editFecha} max={hoyISO()} onChange={(e) => setEditFecha(e.target.value)}
                        style={{ width: '100%', boxSizing: 'border-box', border: '1px solid #cbd5e1', borderRadius: 6, padding: '6px 8px', fontSize: 12, marginBottom: 6 }} />
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button onClick={guardarEdicion} style={{ flex: 1, padding: '6px', background: '#2e7d32', color: '#fff', border: 'none', borderRadius: 6, cursor: 'pointer', fontSize: 12, fontWeight: 700 }}>Guardar</button>
                        <button onClick={() => setEditId(null)} style={{ flex: 1, padding: '6px', background: '#f1f5f9', color: '#334155', border: '1px solid #cbd5e1', borderRadius: 6, cursor: 'pointer', fontSize: 12 }}>Cancelar</button>
                      </div>
                    </div>
                  ) : (
                    <div style={{ padding: '7px 9px' }}>
                      <div style={{ fontSize: 12, fontWeight: 700, color: '#1a1a1a', lineHeight: 1.25 }}>{f.angulo}</div>
                      {!f.legacy && (
                        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 4 }}>
                          <button onClick={() => abrirEdicion(f)} style={{ background: 'none', border: 'none', color: '#0066cc', cursor: 'pointer', fontSize: 11, fontWeight: 700 }}>✏️ Ángulo / fecha</button>
                          <button onClick={() => eliminar(f)} style={{ background: 'none', border: 'none', color: '#cbd5e1', cursor: 'pointer', fontSize: 11 }}>Eliminar</button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        ))
      )}

      <datalist id="angulos-lista">
        {ANGULOS.filter((a) => a !== 'Otro (especificar)').map((a) => <option key={a} value={a} />)}
      </datalist>
    </div>
  );
};

export default FotosPaciente;
