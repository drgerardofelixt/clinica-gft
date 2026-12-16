import { useState, useEffect } from 'react';
import { supabase } from '../../../supabase';

// Expande la taquigrafía del médico (¿a qué acude hoy? + su interpretación de lo que refiere
// el/la paciente) en una nota de consulta estética formal, lista para el expediente (NOM-004).
// Mismo patrón que la nota de obesidad (redactarNotaIA), adaptado a estética.
const redactarNotaEsteticaIA = async ({ taquigrafia, paciente }) => {
  const contexto = `Paciente: ${paciente?.nombre || ''}${paciente?.edad ? `, ${paciente.edad} años` : ''}${paciente?.sexo ? `, ${paciente.sexo}` : ''}. Consulta de medicina estética.`;
  const prompt = `Eres asistente de redacción clínica para el Dr. Gerardo Félix Tapia (medicina estética, México). A partir de la taquigrafía del médico —a qué acude hoy el/la paciente, lo que refiere y la interpretación del médico— redacta una NOTA de consulta estética profesional, lista para expediente conforme a la NOM-004.

REGLAS ESTRICTAS:
- NO inventes datos, cifras, diagnósticos ni exploración que no estén en la taquigrafía o el contexto. Si un dato no está, no lo menciones.
- Español clínico, profesional, sin emojis. Conserva el sentido exacto de lo que escribió el médico.
- Estructura la nota con subtítulos breves: "Motivo de consulta" (a qué acude hoy), "Refiere" (lo que dice el/la paciente) y "Valoración" (impresión del médico). Agrega "Plan" solo si el médico lo escribió.
- Si la taquigrafía está vacía, devuelve una cadena vacía.

Devuelve ÚNICAMENTE un JSON válido (sin markdown ni texto extra) con esta estructura:
{ "nota": "La nota de consulta redactada, con los subtítulos indicados." }

CONTEXTO DEL PACIENTE:
${contexto}

TAQUIGRAFÍA DEL MÉDICO:
${taquigrafia}`;
  const response = await fetch('/api/claude', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: 'claude-haiku-5-5',
      max_tokens: 3000, // techo holgado: el thinking adaptativo consume max_tokens y el JSON se corta
      messages: [{ role: 'user', content: prompt }],
    }),
  });
  if (!response.ok) throw new Error(`Claude API ${response.status}`);
  const apiData = await response.json();
  if (apiData?.type === 'error' || apiData?.error) throw new Error(apiData.error?.message || 'Error de IA');
  const raw = ((apiData.content || []).find((b) => b.type === 'text')?.text || '').replace(/^```json\s*/, '').replace(/\s*```$/, '');
  try { return JSON.parse(raw).nota || ''; } catch { return raw.trim(); }
};

const fmtFecha = (f) => {
  if (!f) return '';
  try { return new Date(f + 'T00:00:00').toLocaleDateString('es-MX', { day: 'numeric', month: 'long', year: 'numeric' }); }
  catch { return f; }
};

const NotaConsultaEstetica = ({ pacienteId, paciente = null }) => {
  const [rapida, setRapida] = useState('');
  const [formal, setFormal] = useState('');
  const [notas, setNotas] = useState([]);
  const [iaLoading, setIaLoading] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState(null);
  const [exito, setExito] = useState(false);

  useEffect(() => { cargar(); /* eslint-disable-next-line */ }, [pacienteId]);

  const cargar = async () => {
    try {
      const { data, error: err } = await supabase
        .from('notas_estetica')
        .select('*')
        .eq('paciente_id', pacienteId)
        .order('created_at', { ascending: false });
      if (err) throw err;
      setNotas(data || []);
    } catch (e) {
      // Si la tabla aún no existe (migración pendiente), no es fatal: se muestra vacío.
      console.warn('No se pudieron cargar notas estéticas:', e.message || e);
      setNotas([]);
    }
  };

  const redactar = async () => {
    const taq = rapida.trim();
    if (!taq) { setError('Escribe primero la nota rápida (a qué acude hoy).'); return; }
    setError(null);
    setIaLoading(true);
    try {
      const nota = await redactarNotaEsteticaIA({ taquigrafia: taq, paciente });
      setFormal(nota || '');
    } catch (e) {
      console.error('redactar nota estética:', e);
      setError('No se pudo redactar con IA. Revisa tu conexión e intenta de nuevo.');
    } finally {
      setIaLoading(false);
    }
  };

  const guardar = async () => {
    const r = rapida.trim();
    const f = formal.trim();
    if (!r && !f) { setError('No hay nada que guardar.'); return; }
    setError(null);
    setGuardando(true);
    try {
      const { error: err } = await supabase.from('notas_estetica').insert({
        paciente_id: pacienteId,
        fecha: new Date().toISOString().split('T')[0],
        nota_rapida: r || null,
        nota_formal: f || null,
      });
      if (err) throw err;
      setRapida('');
      setFormal('');
      setExito(true);
      setTimeout(() => setExito(false), 2500);
      cargar();
    } catch (e) {
      console.error('guardar nota estética:', e);
      setError('No se pudo guardar la nota. ' + (e.message || ''));
    } finally {
      setGuardando(false);
    }
  };

  const eliminar = async (nota) => {
    if (!window.confirm('¿Eliminar esta nota?')) return;
    try {
      const { error: err } = await supabase.from('notas_estetica').delete().eq('id', nota.id);
      if (err) throw err;
      cargar();
    } catch (e) {
      setError('No se pudo eliminar: ' + (e.message || e));
    }
  };

  const labelStyle = { fontSize: 11, fontWeight: 700, color: '#475569', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 6, display: 'block' };
  const areaStyle = { width: '100%', boxSizing: 'border-box', border: '1px solid #cbd5e1', borderRadius: 8, padding: 10, fontSize: 14, fontFamily: 'inherit', resize: 'vertical', color: '#1a1a1a' };

  return (
    <div style={{ color: '#1a1a1a' }}>
      {error && <div style={{ background: '#fee', color: '#c00', padding: 10, borderRadius: 8, marginBottom: 12, fontSize: 13 }}>⚠️ {error}</div>}
      {exito && <div style={{ background: '#e8f5e9', color: '#1b5e20', padding: 10, borderRadius: 8, marginBottom: 12, fontSize: 13 }}>✅ Nota guardada en el expediente.</div>}

      {/* NOTA RÁPIDA (taquigrafía) */}
      <div style={{ marginBottom: 14 }}>
        <label style={labelStyle}>Nota rápida — ¿a qué acude hoy?</label>
        <textarea
          value={rapida}
          onChange={(e) => setRapida(e.target.value)}
          rows={3}
          placeholder="Lo que refiere el/la paciente y tu interpretación (taquigrafía). Ej: acude por arrugas en entrecejo, quiere botox, le preocupa verse cansada…"
          style={areaStyle}
        />
        <div style={{ marginTop: 8 }}>
          <button
            onClick={redactar}
            disabled={iaLoading}
            style={{ padding: '9px 16px', background: iaLoading ? '#cbd5e1' : '#0066cc', color: '#fff', border: 'none', borderRadius: 8, cursor: iaLoading ? 'not-allowed' : 'pointer', fontSize: 13, fontWeight: 700 }}
          >
            {iaLoading ? 'Redactando…' : '✨ Redactar con IA'}
          </button>
        </div>
      </div>

      {/* NOTA FORMAL (editable) */}
      <div style={{ marginBottom: 14 }}>
        <label style={labelStyle}>Nota formal (revisa y edita antes de guardar)</label>
        <textarea
          value={formal}
          onChange={(e) => setFormal(e.target.value)}
          rows={6}
          placeholder="Aquí aparece la nota redactada por la IA. También puedes escribirla tú directamente."
          style={areaStyle}
        />
      </div>

      <button
        onClick={guardar}
        disabled={guardando}
        style={{ padding: '10px 18px', background: guardando ? '#cbd5e1' : '#2e7d32', color: '#fff', border: 'none', borderRadius: 8, cursor: guardando ? 'not-allowed' : 'pointer', fontSize: 14, fontWeight: 700 }}
      >
        {guardando ? 'Guardando…' : '💾 Guardar nota en el expediente'}
      </button>

      {/* HISTORIAL DE NOTAS */}
      {notas.length > 0 && (
        <div style={{ marginTop: 20 }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: '#64748b', marginBottom: 8 }}>Notas anteriores ({notas.length})</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {notas.map((n) => (
              <div key={n.id} style={{ border: '1px solid #e5e7eb', borderRadius: 8, padding: 12, background: '#fafafa' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                  <span style={{ fontSize: 12, fontWeight: 700, color: '#0066cc' }}>{fmtFecha(n.fecha)}</span>
                  <button onClick={() => eliminar(n)} style={{ background: 'none', border: 'none', color: '#94a3b8', cursor: 'pointer', fontSize: 12 }}>Eliminar</button>
                </div>
                {n.nota_formal
                  ? <div style={{ fontSize: 13, whiteSpace: 'pre-wrap', lineHeight: 1.5 }}>{n.nota_formal}</div>
                  : <div style={{ fontSize: 13, color: '#475569', fontStyle: 'italic', whiteSpace: 'pre-wrap' }}>{n.nota_rapida}</div>}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

export default NotaConsultaEstetica;
