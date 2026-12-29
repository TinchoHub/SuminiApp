// frontend/src/components/OcasaLogo.jsx
// Muestra /ocasa-logo.svg en modo claro y /ocasa-logo-dark.svg en modo oscuro (sin filtros CSS).
import { useTheme } from '../context/themeContext';

export function OcasaLogo({ height = 28, className = '', style }) {
  const { isDark } = useTheme();

  return (
    <img
      src={isDark ? '/ocasa-logo-dark.svg' : '/ocasa-logo.svg'}
      alt="OCASA"
      className={className}
      style={{
        height: typeof height === 'number' ? `${height}px` : height,
        width: 'auto',
        objectFit: 'contain',
        display: 'block',
        flexShrink: 0,
        ...style
      }}
    />
  );
}
