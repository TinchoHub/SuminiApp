// frontend/src/components/ThemeToggle.jsx
import { useTheme } from '../context/themeContext';
import { IconMoon, IconSun } from './Icon';

export function ThemeToggle({ className = '', style }) {
  const { isDark, toggleTheme } = useTheme();
  const label = isDark ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro';

  return (
    <button
      type="button"
      onClick={toggleTheme}
      className={`dep-btn dep-btn-theme ${className}`.trim()}
      title={label}
      aria-label={label}
      aria-pressed={isDark}
      style={style}
    >
      {isDark ? <IconSun size={16} /> : <IconMoon size={16} />}
    </button>
  );
}
