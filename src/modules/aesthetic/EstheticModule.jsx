import VistaPacienteEstetica from './VistaPacienteEstetica';

// Entrada del módulo de estética dentro del expediente del paciente.
// Ahora es una sola pantalla con scroll (VistaPacienteEstetica): sin pestañas de
// nivel superior ni asistente por pasos. Las props vista/onVista se ignoran (compat).
const EstheticModule = ({ paciente, firmaB64 = null, vista = null, nuevaConsulta = 0 }) => {
  if (!paciente || !paciente.id) {
    return (
      <div style={{ padding: 20, textAlign: 'center', color: '#666', fontSize: 14 }}>
        ⚠️ No hay paciente seleccionado
      </div>
    );
  }

  return (
    <div style={{ fontFamily: 'system-ui, -apple-system, sans-serif', color: '#1a1a1a', background: '#fff', borderRadius: 12, padding: 16 }}>
      <VistaPacienteEstetica paciente={paciente} firmaB64={firmaB64} seccionInicial={vista} nuevaConsulta={nuevaConsulta} />
    </div>
  );
};

export default EstheticModule;
