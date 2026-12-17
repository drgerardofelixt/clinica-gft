import { useState, useEffect } from 'react';
import { supabase } from '../../supabase';
import HistorialProcedimientos from './HistorialProcedimientos';
import FormularioProcedimiento from './componentes/FormularioProcedimiento';
import HistoriaClinicaForm from './componentes/HistoriaClinicaForm';
import NotaConsultaEstetica from './componentes/NotaConsultaEstetica';
import FotosPaciente from './componentes/FotosPaciente';
import ComparativoEvolucion from './componentes/ComparativoEvolucion';
import AnalizadorIAVision from './componentes/AnalizadorIAVision';
import ConsentimientosEstetica from './componentes/ConsentimientosEstetica';

const TEAL = '#0E7490';

const fmtFecha = (f) => {
  if (!f) return '';
  try { return new Date(String(f).split('T')[0] + 'T00:00:00').toLocaleDateString('es-MX', { day: 'numeric', month: 'long', year: 'numeric' }); }
  catch { return String(f); }
};
const TIPO_PROC = { primera_vez: 'Primera vez', seguimiento: 'Seguimiento', procedimiento: 'Procedimiento', retoque: 'Retoque' };

// Sección colapsable (acordeón). Toda la consulta estética vive en UNA sola pantalla
// con scroll. Las pestañas son grandes y con indicador de estado (✓ listo / contador)
// para ver de un vistazo qué falta; por defecto TODAS colapsadas, se abren una por una.
const Seccion = ({ icono, titulo, sub, abierta, onToggle, badge, estado, children }) => (
  <div style={{ background: '#fff', border: `1px solid ${abierta ? TEAL + '55' : '#e5e7eb'}`, borderRadius: 14, marginBottom: 12, overflow: 'hidden', boxShadow: abierta ? '0 2px 10px rgba(14,116,144,0.08)' : 'none' }}>
    <button
      onClick={onToggle}
      style={{
        width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12,
        padding: '16px 18px', background: abierta ? '#f0f9fb' : '#fff', border: 'none', cursor: 'pointer', textAlign: 'left',
      }}
    >
      <span style={{ display: 'flex', alignItems: 'center', gap: 13, minWidth: 0 }}>
        <span style={{ width: 38, height: 38, borderRadius: 10, background: abierta ? TEAL : '#f1f5f9', color: abierta ? '#fff' : '#334155', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 19, flexShrink: 0, transition: 'all .15s' }}>{icono}</span>
        <span style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
          <span style={{ fontWeight: 800, fontSize: 15.5, color: '#0f172a' }}>{titulo}</span>
          {sub && <span style={{ fontSize: 11.5, color: '#64748b' }}>{sub}</span>}
        </span>
      </span>
      <span style={{ display: 'flex', alignItems: 'center', gap: 10, flexShrink: 0 }}>
        {estado === 'ok' && (
          <span style={{ fontSize: 11, fontWeight: 800, color: '#15803d', background: '#dcfce7', borderRadius: 20, padding: '3px 10px' }}>✓ Listo</span>
        )}
        {estado === 'pend' && (
          <span style={{ fontSize: 11, fontWeight: 800, color: '#92400e', background: '#fef3c7', borderRadius: 20, padding: '3px 10px' }}>Pendiente</span>
        )}
        {badge != null && (
          <span style={{ fontSize: 11.5, fontWeight: 800, color: TEAL, background: '#cff4fb', borderRadius: 20, padding: '3px 11px' }}>{badge}</span>
        )}
        <span style={{ color: abierta ? TEAL : '#94a3b8', fontSize: 15, fontWeight: 700 }}>{abierta ? '▲' : '▼'}</span>
      </span>
    </button>
    {abierta && <div style={{ padding: 18, borderTop: '1px solid #eef2f7' }}>{children}</div>}
  </div>
);

// Mapea el acceso rápido del expediente (vista) a la sección que debe abrirse.
const SECCION_POR_VISTA = { galeria: 'fotos', consentimientos: 'consent', 'nueva-consulta': 'nota', expediente: 'historia' };

// Orden de las secciones (para "expandir/colapsar todo" y estado inicial).
const CLAVES = ['historial', 'nota', 'historia', 'fotos', 'hoy', 'ia', 'consent'];
const TODAS_CERRADAS = CLAVES.reduce((o, k) => ((o[k] = false), o), {});

export const VistaPacienteEstetica = ({ paciente, firmaB64 = null, seccionInicial = null, nuevaConsulta = 0, onUpdate }) => {
  const [procedimientos, setProcedimientos] = useState([]);
  const [fotos, setFotos] = useState({});
  const [fotosCount, setFotosCount] = useState(0);
  const [ultimaNota, setUltimaNota] = useState(null);
  const [ultimaFotoFecha, setUltimaFotoFecha] = useState(null);
  const [tieneIA, setTieneIA] = useState(false);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState(null);
  const [procEditando, setProcEditando] = useState(null); // procedimiento del historial abierto para editar
  const [fotosVersion, setFotosVersion] = useState(0); // sube al cambiar fotos → refresca el comparativo y las fotos de IA
  // Acordeón: por defecto TODAS cerradas; el doctor va abriendo una por una.
  const [abiertas, setAbiertas] = useState(TODAS_CERRADAS);
  const toggle = (k) => setAbiertas((s) => ({ ...s, [k]: !s[k] }));
  const todasAbiertas = CLAVES.every((k) => abiertas[k]);
  const toggleTodas = () => setAbiertas(todasAbiertas ? { ...TODAS_CERRADAS } : CLAVES.reduce((o, k) => ((o[k] = true), o), {}));

  useEffect(() => { cargarDatos(); /* eslint-disable-next-line */ }, [paciente?.id]);

  // Si el expediente pide abrir una sección concreta (botones rápidos: Fotos, Consentim.),
  // se expande sin cerrar las demás.
  useEffect(() => {
    const sec = SECCION_POR_VISTA[seccionInicial];
    if (sec) setAbiertas((s) => ({ ...s, [sec]: true }));
  }, [seccionInicial]);

  // "Nueva consulta" desde el encabezado: abre nota + fotos + procedimiento de hoy y sube arriba.
  useEffect(() => {
    if (!nuevaConsulta) return;
    setAbiertas((s) => ({ ...s, nota: true, fotos: true, hoy: true }));
    try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch { /* noop */ }
  }, [nuevaConsulta]);

  const cargarDatos = async () => {
    try {
      setCargando(true);
      setError(null);

      const { data: procs, error: err1 } = await supabase
        .from('procedimientos_esteticos')
        .select('*')
        .eq('paciente_id', paciente.id)
        .order('fecha_procedimiento', { ascending: false });
      if (err1) throw err1;
      setProcedimientos(procs || []);

      // Última nota (para el resumen del encabezado y mostrarla arriba de la nota de hoy)
      try {
        const { data: notas } = await supabase
          .from('notas_estetica')
          .select('*')
          .eq('paciente_id', paciente.id)
          .order('fecha', { ascending: false })
          .order('created_at', { ascending: false })
          .limit(1);
        setUltimaNota(notas?.[0] || null);
      } catch { setUltimaNota(null); }

      // ¿Ya tiene análisis facial IA guardado? (consultas_iniciales_estetica.analisis_ia)
      try {
        const { data: ci } = await supabase
          .from('consultas_iniciales_estetica')
          .select('analisis_ia')
          .eq('paciente_id', paciente.id)
          .maybeSingle();
        setTieneIA(!!ci?.analisis_ia);
      } catch { setTieneIA(false); }

      // Fotos para el análisis IA: se arman desde el sistema único (fotos_estetica),
      // tomando la MÁS RECIENTE de cada ángulo facial estándar. Si aún no hay nada
      // migrado, se cae al modelo viejo por columnas (consultas_iniciales_estetica).
      const IA_ANGULOS = {
        'Frontal': 'frontal', 'Perfil derecho': 'perfil_d', 'Perfil izquierdo': 'perfil_i',
        '3/4 derecho': 'tres_cuartos_d', '3/4 izquierdo': 'tres_cuartos_i',
      };
      const fotosIA = {};
      const { data: fx } = await supabase
        .from('fotos_estetica')
        .select('angulo, url, fecha, created_at')
        .eq('paciente_id', paciente.id)
        .order('fecha', { ascending: true })
        .order('created_at', { ascending: true });
      (fx || []).forEach((f) => { const k = IA_ANGULOS[f.angulo]; if (k) fotosIA[k] = f.url; }); // asc → se queda la más reciente

      let count = (fx || []).length;
      let maxFecha = (fx || []).reduce((m, f) => (f.fecha && (!m || f.fecha > m) ? f.fecha : m), null);

      if (Object.keys(fotosIA).length === 0 || count === 0) {
        const { data: cons } = await supabase
          .from('consultas_iniciales_estetica')
          .select('created_at, foto_frontal_url, foto_perfil_d_url, foto_perfil_i_url, foto_3cuartos_d_url, foto_3cuartos_i_url')
          .eq('paciente_id', paciente.id)
          .maybeSingle();
        if (cons) {
          if (Object.keys(fotosIA).length === 0) Object.assign(fotosIA, {
            frontal: cons.foto_frontal_url || '', perfil_d: cons.foto_perfil_d_url || '',
            perfil_i: cons.foto_perfil_i_url || '', tres_cuartos_d: cons.foto_3cuartos_d_url || '',
            tres_cuartos_i: cons.foto_3cuartos_i_url || '',
          });
          if (count === 0) {
            const baseCols = [cons.foto_frontal_url, cons.foto_perfil_d_url, cons.foto_perfil_i_url, cons.foto_3cuartos_d_url, cons.foto_3cuartos_i_url].filter(Boolean);
            count = baseCols.length;
            if (!maxFecha && cons.created_at) maxFecha = String(cons.created_at).split('T')[0];
          }
        }
      }
      setFotos(fotosIA);
      setFotosCount(count);
      setUltimaFotoFecha(maxFecha);
    } catch (e) {
      setError(String(e.message || e));
      console.error('Error cargando estética:', e);
    } finally {
      setCargando(false);
    }
  };

  const eliminarProcedimiento = async (proc) => {
    if (!window.confirm('¿Eliminar este procedimiento? Esta acción no se puede deshacer.')) return;
    try {
      const { error: err } = await supabase.from('procedimientos_esteticos').delete().eq('id', proc.id);
      if (err) throw err;
      setProcEditando(null);
      cargarDatos();
    } catch (e) {
      setError('No se pudo eliminar: ' + (e.message || e));
    }
  };

  // Datos derivados para el encabezado
  const ultProc = procedimientos[0] || null;
  const ultimaVisita = [ultProc?.fecha_procedimiento, ultimaNota?.fecha, ultimaFotoFecha]
    .filter(Boolean).map((d) => String(d).split('T')[0]).sort().pop() || null;
  const notaResumen = ultimaNota ? (ultimaNota.nota_formal || ultimaNota.nota_rapida || '') : '';

  const Chip = ({ etiqueta, valor }) => (
    <div style={{ background: '#f8fafc', border: '1px solid #e8eef4', borderRadius: 10, padding: '8px 12px', minWidth: 0 }}>
      <div style={{ fontSize: 10, fontWeight: 800, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: 0.4 }}>{etiqueta}</div>
      <div style={{ fontSize: 13, fontWeight: 700, color: '#0f172a', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{valor}</div>
    </div>
  );

  return (
    <div style={{ color: '#1a1a1a' }}>
      {/* ENCABEZADO DEL PACIENTE — resumen rápido */}
      <div style={{ background: '#fff', border: '1px solid #e5e7eb', borderRadius: 14, padding: 16, marginBottom: 14 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 12 }}>
          <div style={{ width: 46, height: 46, borderRadius: '50%', background: '#cff4fb', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 23 }}>💉</div>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontWeight: 800, fontSize: 17 }}>{paciente.nombre}</div>
            <div style={{ fontSize: 12, color: '#64748b' }}>
              Medicina estética{[paciente.edad && `${paciente.edad} años`, paciente.sexo].filter(Boolean).length ? ' · ' + [paciente.edad && `${paciente.edad} años`, paciente.sexo].filter(Boolean).join(' · ') : ''}
            </div>
          </div>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 8 }}>
          <Chip etiqueta="Última visita" valor={ultimaVisita ? fmtFecha(ultimaVisita) : 'Sin registro'} />
          <Chip etiqueta="Último procedimiento" valor={ultProc ? `${ultProc.tipo_procedimiento || 'Procedimiento'}${ultProc.fecha_procedimiento ? ' · ' + fmtFecha(ultProc.fecha_procedimiento) : ''}` : 'Ninguno'} />
          <Chip etiqueta="Procedimientos" valor={String(procedimientos.length)} />
          <Chip etiqueta="Fotos" valor={String(fotosCount)} />
        </div>
        {notaResumen && (
          <div style={{ marginTop: 10, background: '#f0f9fb', border: `1px solid ${TEAL}22`, borderRadius: 10, padding: '10px 12px' }}>
            <div style={{ fontSize: 10, fontWeight: 800, color: TEAL, textTransform: 'uppercase', letterSpacing: 0.4, marginBottom: 3 }}>
              Última nota{ultimaNota?.fecha ? ` · ${fmtFecha(ultimaNota.fecha)}` : ''}
            </div>
            <div style={{ fontSize: 12.5, color: '#334155', lineHeight: 1.5, display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{notaResumen}</div>
          </div>
        )}
      </div>

      {error && (
        <div style={{ padding: 12, background: '#fee', color: '#c00', borderRadius: 8, marginBottom: 12 }}>⚠️ {error}</div>
      )}

      {cargando ? (
        <div style={{ textAlign: 'center', color: '#666', padding: 24 }}>Cargando...</div>
      ) : (
        <>
          {/* Control: expandir / colapsar todo */}
          <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 8 }}>
            <button onClick={toggleTodas}
              style={{ background: 'none', border: '1px solid #cbd5e1', borderRadius: 8, padding: '6px 12px', cursor: 'pointer', fontSize: 12, fontWeight: 700, color: '#475569' }}>
              {todasAbiertas ? '▲ Colapsar todo' : '▼ Expandir todo'}
            </button>
          </div>

          {/* 1. HISTORIAL DE PROCEDIMIENTOS (arriba: ver consultas anteriores y su nota) */}
          <Seccion
            icono="🗂️" titulo="Historial de procedimientos"
            sub="Consultas y procedimientos anteriores; toca uno para ver su detalle y nota"
            badge={procedimientos.length}
            abierta={abiertas.historial} onToggle={() => toggle('historial')}
          >
            {procEditando ? (
              <div>
                <button
                  onClick={() => setProcEditando(null)}
                  style={{ marginBottom: 12, padding: '7px 14px', border: '1px solid #cbd5e1', background: '#f8fafc', borderRadius: 6, cursor: 'pointer', color: '#334155', fontSize: 13, fontWeight: 'bold' }}
                >
                  ← Volver al historial
                </button>
                <FormularioProcedimiento
                  pacienteId={paciente.id}
                  pacienteNombre={paciente.nombre}
                  procedimientoId={procEditando.id}
                  procedimientoInicial={procEditando}
                  onGuardado={() => { setProcEditando(null); cargarDatos(); }}
                  onEliminar={() => eliminarProcedimiento(procEditando)}
                />
              </div>
            ) : (
              <HistorialProcedimientos
                procedimientos={procedimientos}
                onActualizar={cargarDatos}
                onAbrir={(p) => setProcEditando(p)}
              />
            )}
          </Seccion>

          {/* 2. NOTA DE HOY — ¿A QUÉ ACUDE? (con la nota de la vez pasada arriba) */}
          <Seccion
            icono="📝" titulo="Nota — ¿a qué acude hoy?"
            sub="Nota rápida de lo que refiere el/la paciente; la IA la formaliza"
            estado={ultimaNota ? 'ok' : undefined}
            abierta={abiertas.nota} onToggle={() => toggle('nota')}
          >
            {ultimaNota && (
              <div style={{ marginBottom: 14, background: '#f8fafc', border: '1px solid #e8eef4', borderRadius: 10, padding: '11px 13px' }}>
                <div style={{ fontSize: 10.5, fontWeight: 800, color: '#64748b', textTransform: 'uppercase', letterSpacing: 0.4, marginBottom: 4 }}>
                  Nota de la vez pasada{ultimaNota.fecha ? ` · ${fmtFecha(ultimaNota.fecha)}` : ''}
                </div>
                <div style={{ fontSize: 13, color: '#334155', whiteSpace: 'pre-wrap', lineHeight: 1.5, maxHeight: 180, overflow: 'auto' }}>
                  {ultimaNota.nota_formal || ultimaNota.nota_rapida}
                </div>
              </div>
            )}
            <NotaConsultaEstetica pacienteId={paciente.id} paciente={paciente} />
          </Seccion>

          {/* 3. HISTORIA CLÍNICA */}
          <Seccion
            icono="📋" titulo="Antecedentes e historia clínica"
            sub="Alergias, enfermedades, medicamentos, antecedentes estéticos"
            abierta={abiertas.historia} onToggle={() => toggle('historia')}
          >
            <HistoriaClinicaForm pacienteId={paciente.id} paciente={paciente} />
          </Seccion>

          {/* 4. FOTOS (sistema único: cada foto con su ángulo y fecha; inicio y seguimiento juntos) */}
          <Seccion
            icono="📸" titulo="Fotos del paciente"
            sub="Cada foto con su ángulo y fecha; inicio y seguimientos en el mismo lugar"
            badge={fotosCount} estado={fotosCount > 0 ? 'ok' : undefined}
            abierta={abiertas.fotos} onToggle={() => toggle('fotos')}
          >
            <FotosPaciente pacienteId={paciente.id} onCambio={() => { setFotosVersion((v) => v + 1); cargarDatos(); }} />
            <div style={{ marginTop: 16, paddingTop: 16, borderTop: '1px solid #eef2f7' }}>
              <ComparativoEvolucion pacienteId={paciente.id} pacienteNombre={paciente.nombre} recargar={fotosVersion} />
            </div>
          </Seccion>

          {/* 5. PROCEDIMIENTO DE HOY */}
          <Seccion
            icono="💉" titulo="Procedimiento de hoy"
            sub="Registra lo que se hizo en esta visita"
            abierta={abiertas.hoy} onToggle={() => toggle('hoy')}
          >
            <FormularioProcedimiento
              pacienteId={paciente.id}
              pacienteNombre={paciente.nombre}
              onGuardado={() => { cargarDatos(); setAbiertas((s) => ({ ...s, historial: true })); }}
            />
          </Seccion>

          {/* 6. ANÁLISIS FACIAL CON IA (problemas / detalles) */}
          <Seccion
            icono="🤖" titulo="Análisis facial con IA"
            sub="Detecta los problemas y detalles del rostro a partir de las fotos"
            estado={tieneIA ? 'ok' : undefined}
            abierta={abiertas.ia} onToggle={() => toggle('ia')}
          >
            <AnalizadorIAVision pacienteId={paciente.id} fotosUrls={fotos} onAnalisisGuardado={() => setTieneIA(true)} />
          </Seccion>

          {/* 7. CONSENTIMIENTO INFORMADO (al final: firmar en el iPad) */}
          <Seccion
            icono="📄" titulo="Consentimiento informado (NOM-004)"
            sub="Al final, si se hace: genera y firma el consentimiento en el iPad"
            abierta={abiertas.consent} onToggle={() => toggle('consent')}
          >
            <ConsentimientosEstetica paciente={paciente} firmaB64={firmaB64} />
          </Seccion>
        </>
      )}
    </div>
  );
};

export default VistaPacienteEstetica;
