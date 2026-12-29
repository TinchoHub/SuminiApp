// frontend/src/components/Login.jsx
import { useState } from 'react';
import { supabase } from '../services/api';
import { OcasaLogo } from './OcasaLogo';
import { ThemeToggle } from './ThemeToggle';
import { IconKey, IconAlert, IconMail, IconLock } from './Icon';

export function Login({ onLoginSuccess }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const handleLogin = async (e) => {
    e.preventDefault();
    setLoading(true);
    setErrorMsg('');

    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password
      });

      if (error) {
        setErrorMsg(error.message);
        return;
      }

      if (data?.session && onLoginSuccess) {
        await onLoginSuccess(data.session);
      }
    } catch {
      setErrorMsg('No se pudo conectar con el servicio de autenticación.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="dep-login-grid">
      {/* Panel de marca OCASA */}
      <div style={brandPanelStyle}>
        <div style={brandGlowStyle} aria-hidden="true" />
        <div style={{ position: 'relative', zIndex: 1 }}>
          <div style={logoPlaqueStyle}>
            <OcasaLogo height={32} />
          </div>
          <h2 style={brandTitleStyle}>SuminiApp · Control de Depósito</h2>
          <p style={brandTextStyle}>
            Gestión centralizada de órdenes de compra, turnos de recepción y control de mercadería.
          </p>
        </div>
        <div style={brandFooterStyle}>Operaciones Logísticas · OCASA</div>
      </div>

      {/* Panel de formulario */}
      <div style={formPanelStyle}>
        <div style={floatingToggleStyle}>
          <ThemeToggle />
        </div>
        <div style={cardStyle}>
          <div style={{ marginBottom: '24px' }}>
            <span style={eyebrowStyle}>Acceso al sistema</span>
            <h1 style={headingStyle}>Iniciar sesión</h1>
            <p style={subheadingStyle}>Ingresá tus credenciales para continuar.</p>
          </div>

          {Boolean(errorMsg) && (
            <div style={errorStyle} role="alert">
              <IconAlert size={16} />
              <span>{typeof errorMsg === 'object' ? JSON.stringify(errorMsg) : String(errorMsg)}</span>
            </div>
          )}

          <form onSubmit={handleLogin}>
            <div style={{ marginBottom: '16px' }}>
              <label htmlFor="login-email" style={labelStyle}>
                Correo electrónico
              </label>
              <div style={inputWrapStyle}>
                <span style={inputIconStyle}>
                  <IconMail size={17} />
                </span>
                <input
                  id="login-email"
                  type="email"
                  autoComplete="email"
                  placeholder="usuario@ocasa.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  style={inputStyle}
                  onFocus={(e) => Object.assign(e.target.style, inputFocusStyle)}
                  onBlur={(e) => Object.assign(e.target.style, inputBlurStyle)}
                />
              </div>
            </div>

            <div style={{ marginBottom: '24px' }}>
              <label htmlFor="login-password" style={labelStyle}>
                Contraseña
              </label>
              <div style={inputWrapStyle}>
                <span style={inputIconStyle}>
                  <IconLock size={17} />
                </span>
                <input
                  id="login-password"
                  type="password"
                  autoComplete="current-password"
                  placeholder="••••••••"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  style={inputStyle}
                  onFocus={(e) => Object.assign(e.target.style, inputFocusStyle)}
                  onBlur={(e) => Object.assign(e.target.style, inputBlurStyle)}
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="dep-btn dep-btn-primary"
              style={{ width: '100%', padding: '12px 16px', fontSize: '14.5px' }}
            >
              <IconKey size={17} />
              {loading ? 'Iniciando sesión...' : 'Iniciar sesión'}
            </button>
          </form>

          <div style={cardFooterStyle}>
            <div style={footerLogoWrapStyle}>
              <OcasaLogo height={28} />
            </div>
            <span>SuminiApp</span>
          </div>
        </div>
      </div>
    </div>
  );
}

const brandPanelStyle = {
  position: 'relative',
  overflow: 'hidden',
  display: 'flex',
  flexDirection: 'column',
  justifyContent: 'space-between',
  padding: '48px 44px',
  backgroundColor: 'var(--login-brand-bg)',
  color: '#FFFFFF'
};

const brandGlowStyle = {
  position: 'absolute',
  top: '-120px',
  right: '-80px',
  width: '360px',
  height: '360px',
  borderRadius: '50%',
  background: 'radial-gradient(circle, rgba(0,153,168,0.45), transparent 68%)'
};

const logoPlaqueStyle = {
  display: 'inline-flex',
  alignItems: 'center',
  backgroundColor: 'var(--bg-surface)',
  borderRadius: '9px',
  padding: '32px',
  marginBottom: '28px',
  border: '1px solid var(--line)'
};

const footerLogoWrapStyle = {
  display: 'inline-flex',
  alignItems: 'center',
  backgroundColor: 'var(--bg-surface)',
  padding: '28px'
};

const brandTitleStyle = {
  margin: '0 0 12px',
  fontSize: '26px',
  fontWeight: 700,
  letterSpacing: '-0.02em',
  color: '#FFFFFF'
};

const brandTextStyle = {
  margin: 0,
  fontSize: '15px',
  lineHeight: 1.6,
  color: '#E8F5F6',
  maxWidth: '360px'
};

const brandFooterStyle = {
  position: 'relative',
  zIndex: 1,
  fontSize: '11.5px',
  fontWeight: 600,
  letterSpacing: '0.07em',
  textTransform: 'uppercase',
  color: 'rgba(232, 245, 246, 0.78)'
};

const formPanelStyle = {
  position: 'relative',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  padding: '32px 20px',
  backgroundColor: 'transparent'
};

const floatingToggleStyle = {
  position: 'absolute',
  top: '16px',
  right: '16px',
  zIndex: 2
};

const cardStyle = {
  width: '100%',
  maxWidth: '420px',
  backgroundColor: 'var(--bg-surface)',
  border: '1px solid var(--line)',
  borderRadius: '9px',
  padding: '32px',
  boxShadow: 'var(--shadow-sm)'
};

const eyebrowStyle = {
  display: 'inline-block',
  fontSize: '11.5px',
  fontWeight: 700,
  letterSpacing: '0.08em',
  textTransform: 'uppercase',
  color: 'var(--calypso-d)',
  marginBottom: '8px'
};

const headingStyle = {
  margin: '0 0 6px',
  color: 'var(--calypso-d)',
  fontSize: '24px',
  fontWeight: 700,
  letterSpacing: '-0.02em'
};

const subheadingStyle = { margin: 0, color: 'var(--soft)', fontSize: '14px' };
const labelStyle = {
  display: 'block',
  fontSize: '13px',
  fontWeight: 600,
  color: 'var(--ink)',
  marginBottom: '6px'
};
const inputWrapStyle = { position: 'relative' };
const inputIconStyle = {
  position: 'absolute',
  left: '13px',
  top: '50%',
  transform: 'translateY(-50%)',
  color: 'var(--soft)',
  display: 'flex',
  pointerEvents: 'none'
};
const inputStyle = {
  width: '100%',
  padding: '11px 14px 11px 42px',
  borderRadius: '8px',
  border: '1px solid var(--line)',
  fontSize: '14px',
  fontFamily: 'var(--font)',
  color: 'var(--ink)',
  backgroundColor: 'var(--bg-surface)',
  boxSizing: 'border-box',
  outline: 'none',
  transition: 'border-color .15s, box-shadow .15s'
};
const inputFocusStyle = { borderColor: 'var(--calypso)', boxShadow: '0 0 0 3px var(--calypso-t)' };
const inputBlurStyle = { borderColor: 'var(--line)', boxShadow: 'none' };

const errorStyle = {
  display: 'flex',
  alignItems: 'center',
  gap: '9px',
  padding: '11px 14px',
  backgroundColor: 'var(--danger-tint)',
  color: 'var(--danger)',
  border: '1px solid var(--danger-border)',
  borderRadius: '8px',
  marginBottom: '20px',
  fontSize: '13px',
  fontWeight: 500,
  wordBreak: 'break-word'
};

const cardFooterStyle = {
  marginTop: '24px',
  paddingTop: '16px',
  borderTop: '1px solid var(--line)',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  fontSize: '12px',
  color: 'var(--soft)'
};
