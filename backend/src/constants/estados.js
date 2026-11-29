export const ESTADOS_OC = {
  PENDIENTE_TURNO: 'PENDIENTE_TURNO',
  TURNO_SOLICITADO: 'TURNO_SOLICITADO',
  TURNO_CONFIRMADO: 'TURNO_CONFIRMADO',
  ENTREGADO_PARCIAL: 'ENTREGADO_PARCIAL',
  ENTREGADO_TOTAL: 'ENTREGADO_TOTAL',
  ANULADA: 'ANULADA'
};

export const ESTADOS_OC_LISTA = Object.values(ESTADOS_OC);

// Normaliza estados históricos que puedan existir en la base de datos
export function normalizarEstadoOC(estado) {
  if (!estado) return ESTADOS_OC.PENDIENTE_TURNO;
  switch (estado) {
    case 'ENTREGADO':
    case 'RECIBIDA':
      return ESTADOS_OC.ENTREGADO_TOTAL;
    case 'RECIBIDA_PARCIAL':
      return ESTADOS_OC.ENTREGADO_PARCIAL;
    default:
      return estado;
  }
}

export function esEstadoCerrado(estado) {
  const norm = normalizarEstadoOC(estado);
  return norm === ESTADOS_OC.ENTREGADO_TOTAL || norm === ESTADOS_OC.ANULADA;
}
