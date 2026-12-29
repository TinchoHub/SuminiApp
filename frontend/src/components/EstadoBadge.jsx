import { IconClock, IconCalendar, IconCheck, IconPackage, IconTruck, IconBan } from './Icon';
import { getEstadoLabel } from '../utils/ordenesFilter';

export function EstadoBadge({ estado }) {
  const label = getEstadoLabel(estado);
  let bg = 'var(--badge-neutral-bg)';
  let color = 'var(--badge-neutral-ink)';
  let border = 'var(--badge-neutral-border)';
  let borderStyle = 'solid';
  let extraStyle = {};
  let IconComp = null;

  switch (estado) {
    case 'PENDIENTE_TURNO':
      bg = 'var(--badge-pend-bg)';
      color = 'var(--badge-pend-ink)';
      border = 'var(--badge-pend-border)';
      IconComp = IconClock;
      break;

    case 'TURNO_SOLICITADO':
      bg = 'var(--badge-req-bg)';
      color = 'var(--badge-req-ink)';
      border = 'var(--badge-req-border)';
      borderStyle = 'dashed';
      IconComp = IconCalendar;
      break;

    case 'TURNO_CONFIRMADO':
      bg = 'var(--badge-ok-bg)';
      color = 'var(--badge-ok-ink)';
      border = 'var(--badge-ok-border)';
      IconComp = IconCheck;
      break;

    case 'ENTREGADO_PARCIAL':
    case 'RECIBIDA_PARCIAL':
      bg = 'var(--badge-partial-bg)';
      color = 'var(--badge-partial-ink)';
      border = 'var(--badge-partial-border)';
      extraStyle = { borderLeftWidth: '3px', borderLeftColor: 'var(--green)' };
      IconComp = IconTruck;
      break;

    case 'ENTREGADO_TOTAL':
    case 'ENTREGADO':
    case 'RECIBIDA':
      bg = 'var(--badge-done-bg)';
      color = 'var(--badge-done-ink)';
      border = 'var(--badge-done-border)';
      IconComp = IconPackage;
      break;

    case 'ANULADA':
      bg = 'var(--danger-tint)';
      color = 'var(--danger)';
      border = 'var(--danger-accent)';
      IconComp = IconBan;
      break;

    default:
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
