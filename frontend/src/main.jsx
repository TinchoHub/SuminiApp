import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter, Routes, Route } from 'react-router-dom';
import './index.css';
import './styles/theme.css';
import { ThemeProvider } from './context/ThemeProvider';
import { ToastProvider } from './components/ToastProvider';
import App from './App';
import AgendarTurno from './pages/AgendarTurno';

async function bootstrap() {
  // Carga condicional de polyfills solo si el navegador no soporta la API nativamente
  if (typeof globalThis.Temporal === 'undefined') {
    const temporalModule = await import('temporal-polyfill');
    globalThis.Temporal = temporalModule.Temporal;
    if (temporalModule.toTemporalInstant && !Date.prototype.toTemporalInstant) {
      Date.prototype.toTemporalInstant = temporalModule.toTemporalInstant;
    }
  }

  if (typeof HTMLElement !== 'undefined' && !Object.hasOwn(HTMLElement.prototype, 'popover')) {
    await import('@oddbird/popover-polyfill');
  }

  ReactDOM.createRoot(document.getElementById('root')).render(
    <React.StrictMode>
      <ThemeProvider>
        <ToastProvider>
          <BrowserRouter>
            <Routes>
              {/* Ruta Pública: Portal del Proveedor para agendar turno */}
              <Route path="/agendar/:token" element={<AgendarTurno />} />

              {/* Rutas autenticadas de la consola (/, /ordenes, /calendario, /catalogos, /configuracion, /usuarios) */}
              <Route path="/*" element={<App />} />
            </Routes>
          </BrowserRouter>
        </ToastProvider>
      </ThemeProvider>
    </React.StrictMode>
  );
}

bootstrap();
