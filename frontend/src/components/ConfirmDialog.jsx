import { useEffect, useId, useRef } from 'react';
import { IconAlert } from './Icon';

/**
 * Diálogo nativo de confirmación (<dialog> + <form method="dialog">) que reemplaza window.confirm().
 * Pone autofocus en el botón seguro ("Cancelar") y limpia dialog.returnValue en close.
 */
export function ConfirmDialog({
  isOpen,
  title = 'Confirmar acción',
  message,
  confirmLabel = 'Confirmar',
  cancelLabel = 'Cancelar',
  variant = 'danger',
  onConfirm,
  onCancel
}) {
  const dialogRef = useRef(null);
  const titleId = useId();
  const descId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (isOpen && !dialog.open) {
      dialog.showModal();
    } else if (!isOpen && dialog.open) {
      dialog.close();
    }
  }, [isOpen]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return undefined;

    const handleClose = () => {
      const value = dialog.returnValue;
      dialog.returnValue = '';
      if (value === 'confirm') {
        if (onConfirm) onConfirm();
      } else if (onCancel) {
        onCancel();
      }
    };

    dialog.addEventListener('close', handleClose);
    return () => dialog.removeEventListener('close', handleClose);
  }, [onConfirm, onCancel]);

  return (
    <dialog
      ref={dialogRef}
      className="dep-dialog dep-dialog-confirm"
      aria-labelledby={titleId}
      aria-describedby={descId}
    >
      {isOpen && (
        <div className="dep-dialog-body">
          <div className="dep-dialog-header">
            <div className="dep-dialog-titlewrap">
              <span
                className={`dep-dialog-icon ${variant === 'danger' ? 'dep-dialog-icon-danger' : ''}`}
              >
                <IconAlert size={18} />
              </span>
              <h1 id={titleId} className="dep-dialog-title">
                {title}
              </h1>
            </div>
          </div>

          <p id={descId} className="dep-confirm-message">
            {message}
          </p>

          <form method="dialog" className="dep-dialog-footer">
            <button type="submit" value="cancel" className="dep-btn" autoFocus>
              {cancelLabel}
            </button>
            <button
              type="submit"
              value="confirm"
              className={`dep-btn ${variant === 'danger' ? 'dep-btn-danger-solid' : 'dep-btn-primary'}`}
            >
              {confirmLabel}
            </button>
          </form>
        </div>
      )}
    </dialog>
  );
}
