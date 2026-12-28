import { IconClock, IconCalendar, IconCheck, IconPackage, IconTruck, IconBan } from './Icon';

export function EstadoBadge({ estado }) {
  let label;
  let bg = '#EFEFEF';
  let color = '#15272B';
  let border = '#CBD5D8';
  let borderStyle = 'solid';
  let extraStyle = {};
  let IconComp = null;

  switch (estado) {
    case 'PENDIENTE_TURNO':
      label = 'Pendiente Turno';
      bg = '#FFF5E6';
      color = '#7A4500';
      border = '#FFAB40';
      IconComp = IconClock;
      break;

    case 'TURNO_SOLICITADO':
      label = 'Turno Solicitado';
      bg = '#F4FAFB';
      color = '#056572';
      border = '#0099A8';
      borderStyle = 'dashed';
      IconComp = IconCalendar;
      break;

    case 'TURNO_CONFIRMADO':
      label = 'Turno Confirmado';
      bg = '#E8F5F6';
      color = '#056572';
      border = '#056572';
      IconComp = IconCheck;
      break;

    case 'ENTREGADO_PARCIAL':
    case 'RECIBIDA_PARCIAL':
      label = 'Entregado Parcial';
      bg = '#D5EEF1';
      color = '#034B54';
      border = '#0099A8';
      extraStyle = { borderLeftWidth: '3px', borderLeftColor: '#8FBF4C' };
      IconComp = IconTruck;
      break;

    case 'ENTREGADO_TOTAL':
    case 'ENTREGADO':
    case 'RECIBIDA':
      label = 'Entregado Total';
      bg = '#F1F7E8';
      color = '#2F4D0D';
      border = '#8FBF4C';
      IconComp = IconPackage;
      break;

    case 'ANULADA':
      label = 'Anulada';
      bg = '#FEF2F2';
      color = '#991B1B';
      border = '#F87171';
      IconComp = IconBan;
      break;

    default:
      label = estado || 'Sin Estado';
      break;
  }

  const badgeStyle = {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '5px',
    padding: '3px 10px',
    borderRadius: '12px',
    backgroundColor: bg,
    color,
    border: `1px ${borderStyle} ${border}`,
    fontSize: '11px',
    fontWeight: 700,
    letterSpacing: '0.03em',
    textTransform: 'uppercase',
    lineHeight: 1.5,
    whiteSpace: 'nowrap',
    fontFamily: 'var(--font)',
    ...extraStyle
  };

  return (
    <span style={badgeStyle}>
      {IconComp && <IconComp size={12} strokeWidth={2.25} />}
      {label}
    </span>
  );
}
