const arNumberFormatter = new Intl.NumberFormat('es-AR', {
  maximumFractionDigits: 2
});

export function formatNumberAR(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return '0';
  return arNumberFormatter.format(num);
}
