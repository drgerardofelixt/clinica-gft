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

// Sección colapsable (acordeón). Toda la consulta estética vive en UNA sola pantalla
// con scroll, en orden natural: historia clínica → procedimiento de hoy → fotos →
// análisis IA → consentimiento → historial. Sin pestañas anidadas ni asistente por pasos.
const Seccion = ({ icono, titulo, sub, abierta, onToggle, badge, children }) => (
  <div style={{ background: '#fff', border: '1px solid #e5e7eb', borderRadius: 12, marginBottom: 12, overflow: 'hidden' }}>
    <button
      onClick={onToggle}
      style={{
        width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10,
        padding: '13px 16px', background: abierta ? '#f8fafc' : '#fff', border: 'none', cursor: 'pointer', textAlign: 'left',
      }}
    >
      <span style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
        <span style={{ fontSize: 18, flexShrink: 0 }}>{icono}</span>
        <span style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
          <span style={{ fontWeight: 700, fontSize: 14, color: '#1a1a1a' }}>{titulo}</span>
          {sub && <span style={{ fontSize: 11.5, color: '#64748b' }}>{sub}</span>}
        </span>
      </span>
      <span style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
        {badge != null && (
          <span style={{ fontSize: 11, fontWeight: 700, color: '#0066cc', background: '#e6f1fb', borderRadius: 10, padding: '2px 9px' }}>{badge}</span>
        )}
        <span style={{ color: '#94a3b8', fontSize: 13 }}>{abierta ? '▲' : '▼'}</span>
      </span>
    </button>
    {abierta && <div style={{ padding: 16, borderTop: '1px solid #eef2f7' }}>{children}</div>}
  </div>
);

// Mapea el acceso rápido del expediente (vista) a la sección que debe abrirse.
const SECCION_POR_VISTA = { galeria: 'fotos', consentimientos: 'consent', 'nueva-consulta': 'hoy', expediente: 'historia' };

export const VistaPacienteEstetica = ({ paciente, firmaB64 = null, seccionInicial = null, nuevaConsulta = 0, onUpdate }) => {
  const [procedimientos, setProcedimientos] = useState([]);
  const [fotos, setFotos] = useState({});
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState(null);
  const [procEditando, setProcEditando] = useState(null); // procedimiento del historial abierto para editar
  const [fotosVersion, setFotosVersion] = useState(0); // sube al cambiar fotos → refresca el comparativo y las fotos de IA
  // Acordeón: varias secciones pueden estar abiertas. Por defecto, historia clínica y
  // "procedimiento de hoy" abiertas (lo primero que hace el doctor en la consulta).
  const [abiertas, setAbiertas] = useState({
    nota: true, historia: true, hoy: true, fotos: false, ia: false, historial: false, consent: false,
  });
  const toggle = (k) => setAbiertas((s) => ({ ...s, [k]: !s[k] }));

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

      if (Object.keys(fotosIA).length === 0) {
        const { data: cons } = await supabase
          .from('consultas_iniciales_estetica')
          .select('foto_frontal_url, foto_perfil_d_url, foto_perfil_i_url, foto_3cuartos_d_url, foto_3cuartos_i_url')
          .eq('paciente_id', paciente.id)
          .maybeSingle();
        if (cons) Object.assign(fotosIA, {
          frontal: cons.foto_frontal_url || '', perfil_d: cons.foto_perfil_d_url || '',
          perfil_i: cons.foto_perfil_i_url || '', tres_cuartos_d: cons.foto_3cuartos_d_url || '',
          tres_cuartos_i: cons.foto_3cuartos_i_url || '',
        });
      }
      setFotos(fotosIA);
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

  return (
    <div style={{ color: '#1a1a1a' }}>
      {/* ENCABEZADO DEL PACIENTE */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 16 }}>
        <div style={{ width: 44, height: 44, borderRadius: '50%', background: '#e6f1fb', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 22 }}>💉</div>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontWeight: 800, fontSize: 16 }}>{paciente.nombre}</div>
          <div style={{ fontSize: 12, color: '#64748b' }}>
            Medicina estética{[paciente.edad && `${paciente.edad} años`, paciente.sexo].filter(Boolean).length ? ' · ' + [paciente.edad && `${paciente.edad} años`, paciente.sexo].filter(Boolean).join(' · ') : ''}
          </div>
        </div>
      </div>

      {error && (
        <div style={{ padding: 12, background: '#fee', color: '#c00', borderRadius: 8, marginBottom: 12 }}>⚠️ {error}</div>
      )}

      {cargando ? (
        <div style={{ textAlign: 'center', color: '#666', padding: 24 }}>Cargando...</div>
      ) : (
        <>
          {/* 1. NOTA DE HOY — ¿A QUÉ ACUDE? (nota rápida + IA, como en obesidad) */}
          <Seccion
            icono="📝" titulo="Nota — ¿a qué acude hoy?"
            sub="Nota rápida de lo que refiere el/la paciente; la IA la formaliza"
            abierta={abiertas.nota} onToggle={() => toggle('nota')}
          >
            <NotaConsultaEstetica pacienteId={paciente.id} paciente={paciente} />
          </Seccion>

          {/* 2. HISTORIA CLÍNICA */}
          <Seccion
            icono="📋" titulo="Antecedentes e historia clínica"
            sub="Alergias, enfermedades, medicamentos, antecedentes estéticos"
            abierta={abiertas.historia} onToggle={() => toggle('historia')}
          >
            <HistoriaClinicaForm pacienteId={paciente.id} paciente={paciente} />
          </Seccion>

          {/* 3. FOTOS (sistema único: cada foto con su ángulo y fecha; inicio y seguimiento juntos) */}
          <Seccion
            icono="📸" titulo="Fotos del paciente"
            sub="Cada foto con su ángulo y fecha; inicio y seguimientos en el mismo lugar"
            abierta={abiertas.fotos} onToggle={() => toggle('fotos')}
          >
            <FotosPaciente pacienteId={paciente.id} onCambio={() => { setFotosVersion((v) => v + 1); cargarDatos(); }} />
            <div style={{ marginTop: 16, paddingTop: 16, borderTop: '1px solid #eef2f7' }}>
              <ComparativoEvolucion pacienteId={paciente.id} pacienteNombre={paciente.nombre} recargar={fotosVersion} />
            </div>
          </Seccion>

          {/* 4. PROCEDIMIENTO DE HOY */}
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

          {/* 4. ANÁLISIS FACIAL CON IA (problemas / detalles) */}
          <Seccion
            icono="🤖" titulo="Análisis facial con IA"
            sub="Detecta los problemas y detalles del rostro a partir de las fotos"
            abierta={abiertas.ia} onToggle={() => toggle('ia')}
          >
            <AnalizadorIAVision pacienteId={paciente.id} fotosUrls={fotos} />
          </Seccion>

          {/* 6. HISTORIAL DE PROCEDIMIENTOS */}
          <Seccion
            icono="🗂️" titulo="Historial de procedimientos" badge={procedimientos.length}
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
