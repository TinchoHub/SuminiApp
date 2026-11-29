import { useCallback, useEffect, useRef, useState } from 'react';
import { ToastContext } from './toastContext';
import { IconAlert, IconCheck, IconClose, IconInfo } from './Icon';

function ToastItem({ toast, onDismiss }) {
  const elRef = useRef(null);
  const timerRef = useRef(null);
  const pausedRef = useRef(false);

  const clearTimer = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const scheduleAutoDismiss = useCallback(() => {
    if (!toast.duration || toast.duration <= 0) return;
    clearTimer();
    timerRef.current = setTimeout(() => {
      if (!pausedRef.current) {
        onDismiss(toast.id);
      }
    }, toast.duration);
  }, [toast.id, toast.duration, clearTimer, onDismiss]);

  useEffect(() => {
    const el = elRef.current;
    if (!el) return undefined;

    try {
      if (typeof el.showPopover === 'function' && !el.matches(':popover-open')) {
        el.showPopover();
      }
    } catch {
      // Fallback silencioso si el polyfill aún está cargando
    }

    scheduleAutoDismiss();

    return () => {
      clearTimer();
      try {
        if (typeof el.hidePopover === 'function' && el.matches(':popover-open')) {
          el.hidePopover();
        }
      } catch {
        // Ignorar si ya estaba cerrado
      }
    };
  }, [scheduleAutoDismiss, clearTimer]);

  const handleClose = () => {
    const el = elRef.current;
    try {
      if (el && typeof el.hidePopover === 'function') {
        el.hidePopover();
      }
    } catch {
      // Ignorar
    }
    onDismiss(toast.id);
  };

  const IconComp =
    toast.type === 'success' ? IconCheck : toast.type === 'error' ? IconAlert : IconInfo;

  return (
    <div
      ref={elRef}
      id={toast.domId}
      popover="manual"
      className={`dep-toast dep-toast-${toast.type}`}
      onFocus={() => {
        pausedRef.current = true;
        clearTimer();
      }}
      onBlur={() => {
        pausedRef.current = false;
        scheduleAutoDismiss();
      }}
      onMouseEnter={() => {
        pausedRef.current = true;
        clearTimer();
      }}
      onMouseLeave={() => {
        pausedRef.current = false;
        scheduleAutoDismiss();
      }}
    >
      <span className="dep-toast-icon">
        <IconComp size={16} />
      </span>
      <span className="dep-toast-text">{toast.message}</span>
      <button
        type="button"
        className="dep-toast-close"
        popovertarget={toast.domId}
        popovertargetaction="hide"
        onClick={handleClose}
        aria-label="Cerrar notificación"
      >
        <IconClose size={14} />
      </button>
    </div>
  );
}

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const [liveAnnouncement, setLiveAnnouncement] = useState('');
  const counterRef = useRef(0);

  const dismiss = useCallback((id) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const notify = useCallback((message, { type = 'info', duration = 4500 } = {}) => {
    const text = String(message || '').trim();
    if (!text) return;

    counterRef.current += 1;
    const id = `toast-${Date.now()}-${counterRef.current}`;
    const domId = `dep-${id}`;

    setToasts((prev) => [...prev.slice(-3), { id, domId, message: text, type, duration }]);

    if (typeof document !== 'undefined' && typeof document.ariaNotify === 'function') {
      document.ariaNotify(text);
    } else {
      setLiveAnnouncement('');
      requestAnimationFrame(() => setLiveAnnouncement(text));
    }
  }, []);

  return (
    <ToastContext.Provider value={{ notify, dismiss }}>
      {children}

      <div className="dep-toast-region" role="region" aria-label="Notificaciones">
        {toasts.map((toast) => (
          <ToastItem key={toast.id} toast={toast} onDismiss={dismiss} />
        ))}
      </div>

      <p className="dep-sr-only">Notificaciones del sistema</p>
      <div className="dep-sr-only" aria-live="polite" aria-atomic="true">
        {liveAnnouncement}
      </div>
    </ToastContext.Provider>
  );
}
