import { useState, useEffect, useRef, useCallback } from 'react';
import { supabase } from '../../../supabase';

// Ángulos estándar (los 5 de la consulta inicial). Se usan como etiquetas canónicas
// para alinear la foto de inicio con las de seguimiento del mismo ángulo.
const STD = [
  { col: 'foto_frontal_url', angulo: 'Frontal' },
  { col: 'foto_perfil_d_url', angulo: 'Perfil derecho' },
  { col: 'foto_perfil_i_url', angulo: 'Perfil izquierdo' },
  { col: 'foto_3cuartos_d_url', angulo: '3/4 derecho' },
  { col: 'foto_3cuartos_i_url', angulo: '3/4 izquierdo' },
];
const ORDEN_STD = STD.map((s) => s.angulo);

const diaISO = (d) => {
  try { return new Date(d).toISOString().split('T')[0]; } catch { return String(d || '').split('T')[0]; }
};
const fmtFecha = (f) => {
  if (!f) return '';
  try { return new Date(f + 'T00:00:00').toLocaleDateString('es-MX', { day: 'numeric', month: 'short', year: 'numeric' }); }
  catch { return f; }
};

// Carga una imagen con CORS para poder exportarla en el canvas. Si falla con CORS,
// reintenta sin él (se verá, pero el canvas queda "tainted" y no se podrá descargar).
const cargarImg = (url) => new Promise((resolve) => {
  if (!url) return resolve(null);
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.onload = () => resolve(img);
  img.onerror = () => {
    const img2 = new Image();
    img2.onload = () => resolve(img2);
    img2.onerror = () => resolve(null);
    img2.src = url;
  };
  img.src = url;
});

const ComparativoEvolucion = ({ pacienteId, pacienteNombre = '', recargar = 0 }) => {
  const [sesiones, setSesiones] = useState([]); // [{ key, label, fecha, fotos: {angulo: url} }]
  const [angulos, setAngulos] = useState([]);
  const [modo, setModo] = useState('inicio-ultima'); // 'inicio-ultima' | 'todas'
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [avisoDescarga, setAvisoDescarga] = useState(null);
  const canvasRef = useRef(null);

  const cargar = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);

      // Fuente principal: sistema único fotos_estetica (ángulo + fecha)
      let extra = [];
      try {
        const { data: fx } = await supabase
          .from('fotos_estetica')
          .select('angulo, url, fecha')
          .eq('paciente_id', pacienteId)
          .order('fecha', { ascending: true });
        extra = fx || [];
      } catch { extra = []; }

      // Solo si aún no hay nada migrado, se cae al baseline viejo por columnas.
      let cons = [];
      if (extra.length === 0) {
        const { data } = await supabase
          .from('consultas_iniciales_estetica')
          .select('created_at, foto_frontal_url, foto_perfil_d_url, foto_perfil_i_url, foto_3cuartos_d_url, foto_3cuartos_i_url')
          .eq('paciente_id', pacienteId)
          .order('created_at', { ascending: true });
        cons = data || [];
      }

      // Agrupar todo por día -> sesión
      const porDia = new Map(); // diaISO -> { fecha, fotos: {angulo:url} }
      const add = (dia, angulo, url) => {
        if (!url) return;
        if (!porDia.has(dia)) porDia.set(dia, { fecha: dia, fotos: {} });
        if (!porDia.get(dia).fotos[angulo]) porDia.get(dia).fotos[angulo] = url;
      };

      cons.forEach((c) => {
        const dia = diaISO(c.created_at);
        STD.forEach((s) => add(dia, s.angulo, c[s.col]));
      });
      extra.forEach((f) => add(diaISO(f.fecha), f.angulo, f.url));

      const dias = [...porDia.keys()].sort(); // ascendente
      const ses = dias.map((d, i) => ({
        key: d,
        fecha: d,
        label: i === 0 ? 'Inicio' : `Sesión ${i + 1}`,
        fotos: porDia.get(d).fotos,
      }));

      // Ángulos presentes, estándar primero
      const set = new Set();
      ses.forEach((s) => Object.keys(s.fotos).forEach((a) => set.add(a)));
      const ang = [...set].sort((a, b) => {
        const ia = ORDEN_STD.indexOf(a), ib = ORDEN_STD.indexOf(b);
        if (ia !== -1 || ib !== -1) return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
        return a.localeCompare(b);
      });

      setSesiones(ses);
      setAngulos(ang);
    } catch (e) {
      console.error('Comparativo:', e);
      setError(String(e.message || e));
    } finally {
      setLoading(false);
    }
  }, [pacienteId]);

  useEffect(() => { if (pacienteId) cargar(); }, [pacienteId, cargar, recargar]);

  // Sesiones a mostrar según el modo
  const sesionesVista = modo === 'todas' || sesiones.length <= 2
    ? sesiones
    : [sesiones[0], sesiones[sesiones.length - 1]];

  // Dibuja el comparativo en el canvas cada vez que cambian datos o modo
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || loading) return;
    if (sesionesVista.length < 1 || angulos.length === 0) return;

    let cancelado = false;
    (async () => {
      setAvisoDescarga(null);
      const LEFT = 120, HEAD = 70, CELL = 200, TITLE = 54, GAP = 6;
      const cols = sesionesVista.length, rows = angulos.length;
      const W = LEFT + cols * CELL;
      const H = TITLE + HEAD + rows * CELL;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = W * dpr; canvas.height = H * dpr;
      canvas.style.width = '100%'; canvas.style.maxWidth = W + 'px'; canvas.style.height = 'auto';
      const ctx = canvas.getContext('2d');
      ctx.scale(dpr, dpr);

      // Fondo
      ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, W, H);

      // Título
      ctx.fillStyle = '#0f172a';
      ctx.font = 'bold 20px system-ui, -apple-system, sans-serif';
      ctx.textBaseline = 'middle';
      ctx.fillText(`Evolución${pacienteNombre ? ' — ' + pacienteNombre : ''}`, 16, TITLE / 2);

      // Encabezados de sesión
      sesionesVista.forEach((s, c) => {
        const x = LEFT + c * CELL;
        ctx.fillStyle = c === 0 ? '#0066cc' : '#0f172a';
        ctx.font = 'bold 15px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(s.label, x + CELL / 2, TITLE + 22);
        ctx.fillStyle = '#64748b';
        ctx.font = '12px system-ui, sans-serif';
        ctx.fillText(fmtFecha(s.fecha), x + CELL / 2, TITLE + 44);
      });
      ctx.textAlign = 'left';

      // Precargar imágenes necesarias
      const urls = [];
      angulos.forEach((a) => sesionesVista.forEach((s) => { if (s.fotos[a]) urls.push(s.fotos[a]); }));
      const imgs = {};
      await Promise.all([...new Set(urls)].map(async (u) => { imgs[u] = await cargarImg(u); }));
      if (cancelado) return;

      let tainted = false;
      angulos.forEach((a, r) => {
        const y = TITLE + HEAD + r * CELL;
        // Etiqueta del ángulo (izquierda)
        ctx.fillStyle = '#334155';
        ctx.font = 'bold 12px system-ui, sans-serif';
        wrapText(ctx, a, 10, y + CELL / 2, LEFT - 18, 15);

        sesionesVista.forEach((s, c) => {
          const x = LEFT + c * CELL;
          const bx = x + GAP, by = y + GAP, bw = CELL - GAP * 2, bh = CELL - GAP * 2;
          const url = s.fotos[a];
          const img = url && imgs[url];
          if (img) {
            // cover-fit con recorte
            ctx.save();
            ctx.beginPath(); ctx.rect(bx, by, bw, bh); ctx.clip();
            const scale = Math.max(bw / img.width, bh / img.height);
            const dw = img.width * scale, dh = img.height * scale;
            ctx.drawImage(img, bx + (bw - dw) / 2, by + (bh - dh) / 2, dw, dh);
            ctx.restore();
            ctx.strokeStyle = '#e2e8f0'; ctx.strokeRect(bx, by, bw, bh);
          } else {
            ctx.fillStyle = '#f1f5f9'; ctx.fillRect(bx, by, bw, bh);
            ctx.strokeStyle = '#e2e8f0'; ctx.strokeRect(bx, by, bw, bh);
            ctx.fillStyle = '#cbd5e1'; ctx.font = '12px system-ui, sans-serif'; ctx.textAlign = 'center';
            ctx.fillText('—', bx + bw / 2, by + bh / 2);
            ctx.textAlign = 'left';
          }
        });
      });

      // ¿Se puede exportar?
      try { canvas.toDataURL('image/jpeg'); } catch { tainted = true; }
      if (tainted) setAvisoDescarga('Las fotos no permiten exportar la imagen directamente (CORS). Se ve bien aquí, pero para descargar quizá haya que ajustar el bucket de Storage.');
    })();

    return () => { cancelado = true; };
  }, [sesionesVista, angulos, loading, pacienteNombre]);

  const descargar = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    try {
      const url = canvas.toDataURL('image/jpeg', 0.92);
      const a = document.createElement('a');
      a.href = url;
      a.download = `comparativo_${(pacienteNombre || 'paciente').replace(/\s+/g, '_')}_${new Date().toISOString().split('T')[0]}.jpg`;
      a.click();
    } catch {
      setAvisoDescarga('No se pudo exportar la imagen (CORS en Storage). Puedes tomar captura de pantalla mientras tanto.');
    }
  };

  if (loading) return <div style={{ color: '#666', fontSize: 13, padding: 8 }}>Generando comparativo…</div>;
  if (error) return <div style={{ background: '#fee', color: '#c00', padding: 10, borderRadius: 8, fontSize: 13 }}>⚠️ {error}</div>;

  const hayComparativo = sesiones.length >= 2;

  return (
    <div style={{ color: '#1a1a1a' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 10, flexWrap: 'wrap' }}>
        <div style={{ fontSize: 13, fontWeight: 700, color: '#334155' }}>Comparativo antes / después (automático)</div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          {sesiones.length > 2 && (
            <div style={{ display: 'inline-flex', border: '1px solid #cbd5e1', borderRadius: 8, overflow: 'hidden' }}>
              {[['inicio-ultima', 'Inicio y última'], ['todas', 'Todas las sesiones']].map(([v, l]) => (
                <button
                  key={v}
                  onClick={() => setModo(v)}
                  style={{ padding: '7px 12px', border: 'none', cursor: 'pointer', fontSize: 12.5, fontWeight: 700, background: modo === v ? '#0066cc' : '#fff', color: modo === v ? '#fff' : '#334155' }}
                >
                  {l}
                </button>
              ))}
            </div>
          )}
          <button onClick={cargar} style={{ padding: '7px 12px', border: '1px solid #cbd5e1', background: '#f8fafc', borderRadius: 8, cursor: 'pointer', fontSize: 12.5, fontWeight: 700, color: '#334155' }}>🔄 Actualizar</button>
          {hayComparativo && (
            <button onClick={descargar} style={{ padding: '7px 12px', border: 'none', background: '#2e7d32', color: '#fff', borderRadius: 8, cursor: 'pointer', fontSize: 12.5, fontWeight: 700 }}>⬇️ Descargar imagen</button>
          )}
        </div>
      </div>

      {!hayComparativo ? (
        <div style={{ fontSize: 12.5, color: '#94a3b8', padding: '6px 0' }}>
          Aún no hay con qué comparar. En cuanto agregues fotos en una visita posterior, aquí se arma solo la imagen de inicio vs. después.
        </div>
      ) : (
        <>
          <div style={{ border: '1px solid #e5e7eb', borderRadius: 10, overflow: 'auto', background: '#fff', padding: 6 }}>
            <canvas ref={canvasRef} />
          </div>
          {avisoDescarga && <div style={{ marginTop: 8, fontSize: 12, color: '#b45309', background: '#fffbeb', border: '1px solid #fde68a', borderRadius: 8, padding: 8 }}>{avisoDescarga}</div>}
        </>
      )}
    </div>
  );
};

// Envuelve texto en varias líneas centradas verticalmente, para la etiqueta del ángulo.
function wrapText(ctx, text, x, cy, maxW, lineH) {
  const words = String(text).split(' ');
  const lines = [];
  let line = '';
  words.forEach((w) => {
    const test = line ? line + ' ' + w : w;
    if (ctx.measureText(test).width > maxW && line) { lines.push(line); line = w; }
    else line = test;
  });
  if (line) lines.push(line);
  const startY = cy - ((lines.length - 1) * lineH) / 2;
  lines.forEach((l, i) => ctx.fillText(l, x, startY + i * lineH));
}

export default ComparativoEvolucion;
