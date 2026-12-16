import { useState, useEffect, useRef } from 'react';
import { supabase } from '../../../supabase';

// Catálogo de ángulos frecuentes en medicina estética (además de los 5 estándar).
// Al agregar una foto se despliega este menú para etiquetar el ángulo.
const ANGULOS = [
  // Ángulos estándar (mismos nombres que la consulta inicial) para alinear el
  // comparativo de inicio vs. seguimiento del mismo ángulo.
  'Frontal',
  'Perfil derecho',
  'Perfil izquierdo',
  '3/4 derecho',
  '3/4 izquierdo',
  'Frente / entrecejo',
  'Zona periocular (ojos)',
  'Nariz',
  'Surcos nasogenianos',
  'Labios / peribucal',
  'Mentón',
  'Línea mandibular',
  'Cuello / submentón (papada)',
  'Escote',
  'Vista superior',
  'Vista inferior (submentón)',
  'Pómulos',
  'Manos',
  'Cuerpo completo',
  'Otro (especificar)',
];

const fmtFecha = (f) => {
  if (!f) return '';
  try { return new Date(f + 'T00:00:00').toLocaleDateString('es-MX', { day: 'numeric', month: 'short', year: 'numeric' }); }
  catch { return f; }
};

const FotosAdicionales = ({ pacienteId }) => {
  const [fotos, setFotos] = useState([]);
  const [menuAbierto, setMenuAbierto] = useState(false);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState(null);
  const inputRef = useRef(null);
  const anguloPendiente = useRef(null);

  useEffect(() => { cargar(); /* eslint-disable-next-line */ }, [pacienteId]);

  const cargar = async () => {
    try {
      const { data, error: err } = await supabase
        .from('fotos_estetica')
        .select('*')
        .eq('paciente_id', pacienteId)
        .order('created_at', { ascending: false });
      if (err) throw err;
      setFotos(data || []);
    } catch (e) {
      // Tabla aún no creada (migración pendiente): no es fatal.
      console.warn('No se pudieron cargar fotos adicionales:', e.message || e);
      setFotos([]);
    }
  };

  const elegirAngulo = (angulo) => {
    setMenuAbierto(false);
    let etiqueta = angulo;
    if (angulo === 'Otro (especificar)') {
      const txt = window.prompt('¿Qué ángulo o zona es esta foto?');
      if (!txt || !txt.trim()) return;
      etiqueta = txt.trim();
    }
    anguloPendiente.current = etiqueta;
    if (inputRef.current) {
      inputRef.current.value = '';
      inputRef.current.click();
    }
  };

  const onArchivo = async (e) => {
    const archivo = e.target.files?.[0];
    const angulo = anguloPendiente.current;
    if (!archivo || !angulo) return;
    try {
      setError(null);
      setCargando(true);

      const timestamp = Date.now();
      const slug = angulo.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || 'otro';
      const ruta = `fotos-estetica/${pacienteId}/extra_${slug}_${timestamp}.jpg`;

      const { error: errSubida } = await supabase.storage
        .from('clinica-gft-storage')
        .upload(ruta, archivo, { cacheControl: '3600', upsert: true });
      if (errSubida) throw errSubida;

      const { data: urlData } = supabase.storage.from('clinica-gft-storage').getPublicUrl(ruta);

      const { error: errIns } = await supabase.from('fotos_estetica').insert({
        paciente_id: pacienteId,
        angulo,
        url: urlData.publicUrl,
        fecha: new Date().toISOString().split('T')[0],
      });
      if (errIns) throw errIns;

      anguloPendiente.current = null;
      cargar();
    } catch (err) {
      console.error('Error subiendo foto adicional:', err);
      setError(err.message || 'No se pudo subir la foto. ¿Ya corriste el SQL de fotos_estetica?');
    } finally {
      setCargando(false);
    }
  };

  const eliminar = async (foto) => {
    if (!window.confirm('¿Eliminar esta foto?')) return;
    try {
      const { error: err } = await supabase.from('fotos_estetica').delete().eq('id', foto.id);
      if (err) throw err;
      cargar();
    } catch (e) {
      setError('No se pudo eliminar: ' + (e.message || e));
    }
  };

  return (
    <div style={{ color: '#1a1a1a' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 10, flexWrap: 'wrap' }}>
        <div style={{ fontSize: 13, fontWeight: 700, color: '#334155' }}>Otros ángulos</div>
        <div style={{ position: 'relative' }}>
          <button
            onClick={() => setMenuAbierto((v) => !v)}
            disabled={cargando}
            style={{ padding: '8px 14px', background: cargando ? '#cbd5e1' : '#0066cc', color: '#fff', border: 'none', borderRadius: 8, cursor: cargando ? 'not-allowed' : 'pointer', fontSize: 13, fontWeight: 700 }}
          >
            {cargando ? 'Subiendo…' : '➕ Agregar foto de otro ángulo'}
          </button>
          {menuAbierto && (
            <>
              {/* backdrop para cerrar al tocar fuera */}
              <div onClick={() => setMenuAbierto(false)} style={{ position: 'fixed', inset: 0, zIndex: 40 }} />
              <div style={{ position: 'absolute', right: 0, top: '110%', zIndex: 41, background: '#fff', border: '1px solid #e2e8f0', borderRadius: 10, boxShadow: '0 8px 24px rgba(0,0,0,0.15)', padding: 6, width: 240, maxHeight: 320, overflowY: 'auto' }}>
                <div style={{ fontSize: 11, color: '#94a3b8', padding: '4px 10px 6px' }}>Elige el ángulo o zona</div>
                {ANGULOS.map((a) => (
                  <button
                    key={a}
                    onClick={() => elegirAngulo(a)}
                    style={{ display: 'block', width: '100%', textAlign: 'left', padding: '9px 10px', background: 'none', border: 'none', borderRadius: 6, cursor: 'pointer', fontSize: 13, color: '#1a1a1a' }}
                    onMouseEnter={(e) => (e.currentTarget.style.background = '#f1f5f9')}
                    onMouseLeave={(e) => (e.currentTarget.style.background = 'none')}
                  >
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

      {fotos.length === 0 ? (
        <div style={{ fontSize: 12.5, color: '#94a3b8', padding: '6px 0' }}>
          Aún no hay fotos de otros ángulos. Usa el botón para agregar (papada, labios, mentón, manos, cuerpo, etc.).
        </div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))', gap: 10 }}>
          {fotos.map((f) => (
            <div key={f.id} style={{ border: '1px solid #e5e7eb', borderRadius: 8, overflow: 'hidden', background: '#fafafa' }}>
              <a href={f.url} target="_blank" rel="noreferrer" style={{ display: 'block', height: 120, background: '#fff' }}>
                <img src={f.url} alt={f.angulo} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
              </a>
              <div style={{ padding: '7px 9px' }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: '#1a1a1a', lineHeight: 1.25 }}>{f.angulo}</div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 3 }}>
                  <span style={{ fontSize: 10.5, color: '#94a3b8' }}>{fmtFecha(f.fecha)}</span>
                  <button onClick={() => eliminar(f)} style={{ background: 'none', border: 'none', color: '#cbd5e1', cursor: 'pointer', fontSize: 11 }}>Eliminar</button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export default FotosAdicionales;
