import { createClient } from '@supabase/supabase-js'

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY)

// Convierte objeto paciente a fila de Supabase (solo columnas seguras)
const pacienteToRow = (p) => ({
  id: String(p.id),
  nombre: p.nombre || '',
  telefono: p.telefono || '',
  sexo: p.sexo || '',
  datos_clinicos: JSON.stringify(p)
})

// Reconstruye objeto paciente completo desde fila de Supabase
const rowToPaciente = (row) => {
  try {
    const datos = row.datos_clinicos ? JSON.parse(row.datos_clinicos) : {}
    return { ...datos, id: row.id, nombre: row.nombre, telefono: row.telefono, sexo: datos.sexo || row.sexo || '' }
  } catch {
    return { id: row.id, nombre: row.nombre || '', telefono: row.telefono || '', sexo: row.sexo || '' }
  }
}

export const getPacientes = async () => {
  const { data, error } = await supabase
    .from('pacientes')
    .select('id, nombre, telefono, sexo, datos_clinicos')
    .order('nombre')
  if (error) throw error
  return (data || []).map(rowToPaciente)
}

// Rol del usuario con sesión iniciada ('admin' | 'asistente' | null). La app lo usa para
// decidir qué puede ver/hacer. La fuente de verdad real son las políticas RLS en la base.
export const getRolActual = async () => {
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return null
  const { data, error } = await supabase.from('perfiles').select('rol').eq('user_id', user.id).maybeSingle()
  // La verdad real la imponen las políticas RLS; este rol es solo para la interfaz.
  if (error) { console.warn('getRolActual:', error.message); return 'admin' } // tabla aún no creada → no bloquear al dueño
  return data?.rol || 'asistente'   // usuario sin perfil asignado → mínimo privilegio
}

// Directorio de pacientes SIN datos clínicos (vista segura). Lo usa la asistente: solo contacto.
export const getPacientesDirectorio = async () => {
  const { data, error } = await supabase
    .from('pacientes_directorio')
    .select('id, nombre, telefono, sexo')
    .order('nombre')
  if (error) throw error
  return (data || []).map(r => ({ id: r.id, nombre: r.nombre || '', telefono: r.telefono || '', sexo: r.sexo || '' }))
}

// Alta de paciente para la asistente: inserta SIN leer de vuelta el expediente (RLS le niega el
// SELECT del expediente). El id ya se genera en la app, así que no hace falta el readback.
export const savePacienteBasico = async (paciente) => {
  const row = pacienteToRow(paciente)
  const { error } = await supabase.from('pacientes').insert(row)
  if (error) throw error
  return { id: paciente.id, nombre: paciente.nombre || '', telefono: paciente.telefono || '', sexo: paciente.sexo || '' }
}

export const savePaciente = async (paciente) => {
  const row = pacienteToRow(paciente)
  const { data, error } = await supabase
    .from('pacientes')
    .upsert(row, { onConflict: 'id' })
    .select('id, nombre, telefono, sexo, datos_clinicos')
  if (!error) return rowToPaciente(data[0])
  // La asistente puede INSERTAR un paciente nuevo, pero no hacer upsert (no tiene política UPDATE) ni
  // leer de vuelta el expediente (RLS solo-admin). Reintenta con un INSERT plano, sin readback
  // (el id ya lo generó la app, así que no hace falta recuperarlo).
  const retry = await supabase.from('pacientes').insert(row)
  if (retry.error) throw retry.error
  return { id: paciente.id, nombre: paciente.nombre || '', telefono: paciente.telefono || '', sexo: paciente.sexo || '' }
}

export const deletePaciente = async (id) => {
  const { error } = await supabase.from('pacientes').delete().eq('id', id)
  if (error) throw error
}

export const saveConsulta = async () => {}
export const saveReceta = async () => {}
export const saveLaboratorio = async () => {}
export const saveCita = async () => {}

// ── CONFIGURACIÓN ──────────────────────────────────────────────

export const getConfig = async (clave) => {
  const { data, error } = await supabase
    .from('configuracion')
    .select('valor')
    .eq('clave', clave)
    .maybeSingle()
  if (error) throw error
  return data?.valor || null
}

export const setConfig = async (clave, valor) => {
  const { error } = await supabase
    .from('configuracion')
    .upsert({ clave, valor, updated_at: new Date().toISOString() }, { onConflict: 'clave' })
  if (error) throw error
}

// ── ESTADÍSTICAS MENSUALES (snapshot re-generable por mes) ─────────────────────
export const guardarSnapshotMes = async (mes, datos) => {
  const { error } = await supabase
    .from('estadisticas_mensuales')
    .upsert({ mes, datos, actualizado: new Date().toISOString() }, { onConflict: 'mes' })
  if (error) throw error
}

export const listarSnapshots = async () => {
  const { data, error } = await supabase
    .from('estadisticas_mensuales')
    .select('mes, datos, actualizado')
    .order('mes', { ascending: true })
  if (error) throw error
  return data || []
}

export const obtenerSnapshot = async (mes) => {
  const { data, error } = await supabase
    .from('estadisticas_mensuales')
    .select('mes, datos, actualizado')
    .eq('mes', mes)
    .maybeSingle()
  if (error) throw error
  return data || null
}

// ── CITAS (Agenda v2) ──────────────────────────────────────────
// Hermosillo es UTC-7 fijo (sin horario de verano). Convertimos ISO local naive → instante exacto.
const aOffsetHermosillo = (iso) => {
  if (!iso) return iso
  if (/[zZ]|[+-]\d{2}:\d{2}$/.test(iso)) return iso          // ya trae offset/Z
  const base = iso.length === 16 ? iso + ':00' : iso          // YYYY-MM-DDTHH:MM → +segundos
  return base + '-07:00'
}

// Mapa campo-objeto (camelCase) → columna (snake_case) para updates parciales
const CITA_FIELD_MAP = {
  googleEventId: 'google_event_id', calendarId: 'calendar_id', pacienteId: 'paciente_id',
  pacienteNombre: 'paciente_nombre', tipo: 'tipo', medicamento: 'medicamento', dosis: 'dosis',
  numeroVisita: 'numero_visita', inicio: 'inicio', fin: 'fin', estado: 'estado',
  origen: 'origen',
  origenUltimoCambio: 'origen_ultimo_cambio', tituloGenerado: 'titulo_generado',
  pendienteSincronizar: 'pendiente_sincronizar',
  area: 'area', modalidad: 'modalidad', procedimiento: 'procedimiento',
  creadoPor: 'creado_por',
}

const citaToRow = (c) => ({
  id: c.id,
  google_event_id: c.googleEventId || null,
  calendar_id: c.calendarId || null,
  paciente_id: c.pacienteId || null,
  paciente_nombre: c.pacienteNombre || '',
  tipo: c.tipo,
  medicamento: c.medicamento || null,
  dosis: c.dosis || null,
  origen: c.origen || null,
  numero_visita: c.numeroVisita != null ? c.numeroVisita : null,
  inicio: aOffsetHermosillo(c.inicio),
  fin: aOffsetHermosillo(c.fin),
  estado: c.estado || 'agendada',
  version: c.version || 1,
  ultima_modificacion: c.ultimaModificacion || new Date().toISOString(),
  origen_ultimo_cambio: c.origenUltimoCambio || 'app',
  titulo_generado: c.tituloGenerado || null,
  pendiente_sincronizar: !!c.pendienteSincronizar,
  area: c.area || null,              // 'obesidad' | 'estetica'
  modalidad: c.modalidad || null,    // 'presencial' | 'linea'
  procedimiento: c.procedimiento || null,  // nota libre: procedimiento estético solicitado
  creado_por: c.creadoPor || null,   // quién agendó la cita
})

const rowToCita = (r) => ({
  id: r.id,
  googleEventId: r.google_event_id || null,
  calendarId: r.calendar_id || null,
  pacienteId: r.paciente_id || null,
  pacienteNombre: r.paciente_nombre || '',
  tipo: r.tipo,
  medicamento: r.medicamento || null,
  dosis: r.dosis || null,
  origen: r.origen || null,
  numeroVisita: r.numero_visita != null ? r.numero_visita : null,
  inicio: r.inicio,
  fin: r.fin,
  estado: r.estado || 'agendada',
  version: r.version || 1,
  ultimaModificacion: r.ultima_modificacion || null,
  origenUltimoCambio: r.origen_ultimo_cambio || 'app',
  tituloGenerado: r.titulo_generado || null,
  pendienteSincronizar: !!r.pendiente_sincronizar,
  area: r.area || null,
  modalidad: r.modalidad || null,
  procedimiento: r.procedimiento || null,
  creadoPor: r.creado_por || null,
  creadoEn: r.creado_en || null,
})

const citaPatchToRow = (cambios) => {
  const row = {}
  for (const [k, v] of Object.entries(cambios || {})) {
    const col = CITA_FIELD_MAP[k]
    if (!col) continue
    row[col] = (k === 'inicio' || k === 'fin') ? aOffsetHermosillo(v) : v
  }
  return row
}

export const crearCita = async (cita) => {
  const row = citaToRow(cita)
  let { data, error } = await supabase.from('citas').insert(row).select('*')
  // Resiliencia: si la columna creado_por aún no existe en la BD (migración pendiente),
  // reintenta sin ella para no romper el agendado. El resto de los datos se guardan igual.
  if (error && /creado_por/.test(error.message || '') && 'creado_por' in row) {
    const { creado_por, ...sinCreadoPor } = row
    const retry = await supabase.from('citas').insert(sinCreadoPor).select('*')
    data = retry.data; error = retry.error
  }
  if (error) throw error
  return rowToCita(data[0])
}

export const actualizarCita = async (id, cambios = {}) => {
  // Lee la versión actual para incrementarla atómicamente desde el cliente
  const { data: cur, error: e1 } = await supabase.from('citas').select('version').eq('id', id).single()
  if (e1) throw e1
  const patch = citaPatchToRow(cambios)
  patch.version = (cur?.version || 1) + 1
  patch.ultima_modificacion = new Date().toISOString()
  const { data, error } = await supabase.from('citas').update(patch).eq('id', id).select('*')
  if (error) throw error
  return rowToCita(data[0])
}

export const borrarCita = async (id) => {
  const { error } = await supabase.from('citas').delete().eq('id', id)
  if (error) throw error
}

export const listarCitas = async ({ desde, hasta } = {}) => {
  let q = supabase.from('citas').select('*').order('inicio', { ascending: true })
  if (desde) q = q.gte('inicio', aOffsetHermosillo(desde))
  if (hasta) q = q.lte('inicio', aOffsetHermosillo(hasta))
  const { data, error } = await q
  if (error) throw error
  return (data || []).map(rowToCita)
}

// Citas que SOLAPAN el rango [desde, hasta] (no solo las que INICIAN en él). Necesario para que un
// evento largo (viaje, vacaciones, bloque de varias horas/días) aparezca ocupado en TODOS los días que
// abarca, no solo el día en que empieza. Overlap: inicio < hasta && fin > desde.
export const listarCitasSolapando = async ({ desde, hasta } = {}) => {
  let q = supabase.from('citas').select('*').order('inicio', { ascending: true })
  if (hasta) q = q.lt('inicio', aOffsetHermosillo(hasta))
  if (desde) q = q.gt('fin', aOffsetHermosillo(desde))
  const { data, error } = await q
  if (error) throw error
  return (data || []).map(rowToCita)
}

export const obtenerCitaPorGoogleEventId = async (googleEventId) => {
  if (!googleEventId) return null
  const { data, error } = await supabase.from('citas').select('*').eq('google_event_id', googleEventId).maybeSingle()
  if (error) throw error
  return data ? rowToCita(data) : null
}
