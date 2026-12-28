import { formatNumberAR } from './format.js';

export const COLUMN_FILTERS_INITIAL = {
  numero_oc: '',
  fecha_emision: '',
  fecha_limite_entrega: '',
  proveedor: '',
  insumos: '',
  turno: '',
  estado: ''
};

export function normalizarTextoBusqueda(value) {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

export function getEstadoLabel(estado) {
  switch (estado) {
    case 'PENDIENTE_TURNO':
      return 'Pendiente Turno';
    case 'TURNO_SOLICITADO':
      return 'Turno Solicitado';
    case 'TURNO_CONFIRMADO':
      return 'Turno Confirmado';
    case 'ENTREGADO_PARCIAL':
    case 'RECIBIDA_PARCIAL':
      return 'Entregado Parcial';
    case 'ENTREGADO_TOTAL':
    case 'ENTREGADO':
    case 'RECIBIDA':
      return 'Entregado Total';
    case 'ANULADA':
      return 'Anulada';
    default:
      return estado || 'Sin Estado';
  }
}

export function getColumnDisplayTexts(oc, { estadoNorm, turno }) {
  const fEmision = oc.fecha_emision || oc.created_at?.split('T')[0] || 'N/A';
  const fLimite = oc.fecha_limite_entrega || '';
  const provNombre = oc.proveedores?.nombre || 'Sin Proveedor';
  const provMail = oc.proveedores?.email_contacto || oc.proveedores?.email || '';
  const items = oc.orden_compra_items || [];
  const insumosTexto = items
    .map(
      (item) =>
        `${item.productos?.sku || ''} ${formatNumberAR(item.cantidad_recibida || 0)} / ${formatNumberAR(item.cantidad_solicitada)}`
    )
    .join(' ');
  const turnoTexto = turno
    ? `${turno.fecha_turno || ''} ${turno.hora_inicio?.slice(0, 5) || ''} hs`
    : 'Sin agendar';
  const estadoTexto = getEstadoLabel(estadoNorm);

  return {
    numero_oc: oc.numero_oc || '',
    fecha_emision: fEmision,
    fecha_limite_entrega: fLimite,
    proveedor: `${provNombre} ${provMail}`.trim(),
    insumos: insumosTexto,
    turno: turnoTexto,
    estado: estadoTexto
  };
}

export function matchesColumnFilters(displayTexts, columnFilters) {
  for (const [colKey, rawFilter] of Object.entries(columnFilters)) {
    const query = normalizarTextoBusqueda(rawFilter);
    if (!query) continue;
    const cellText = normalizarTextoBusqueda(displayTexts[colKey]);
    if (!cellText.includes(query)) return false;
  }
  return true;
}
