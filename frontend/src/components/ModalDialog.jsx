import { useEffect, useRef } from 'react';

/**
 * Envoltorio accesible sobre el elemento nativo <dialog> abierto con showModal().
 * - No agrega role="dialog" ni aria-modal redundantes (el navegador los provee).
 * - Soporta cierre con Esc nativo y light-dismiss con closedby="any" + fallback pointerdown/pointerup.
 */
export function ModalDialog({
  isOpen,
  onClose,
  labelledBy,
  ariaLabel,
  maxWidth = '680px',
  closedBy = 'any',
  children
}) {
  const dialogRef = useRef(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (isOpen) {
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [isOpen]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return undefined;

    const handleClose = () => {
      dialog.returnValue = '';
      if (isOpen && onClose) {
        onClose();
      }
    };

    dialog.addEventListener('close', handleClose);

    // Fallback progresivo de light-dismiss para navegadores sin closedby nativo (ej. Safari)
    let cleanupBackdrop = null;
    if (closedBy === 'any' && !('closedBy' in HTMLDialogElement.prototype)) {
      const outside = (e) => {
        const r = dialog.getBoundingClientRect();
        return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
      };
      let pressedOutside = false;
      const onDown = (e) => {
        pressedOutside = outside(e);
      };
      const onUp = (e) => {
        if (pressedOutside && outside(e) && dialog.open) {
          dialog.close();
        }
      };
      dialog.addEventListener('pointerdown', onDown);
      dialog.addEventListener('pointerup', onUp);
      cleanupBackdrop = () => {
        dialog.removeEventListener('pointerdown', onDown);
        dialog.removeEventListener('pointerup', onUp);
      };
    }

    return () => {
      dialog.removeEventListener('close', handleClose);
      if (cleanupBackdrop) cleanupBackdrop();
    };
  }, [isOpen, onClose, closedBy]);

  return (
    <dialog
      ref={dialogRef}
      className="dep-dialog"
      style={{ maxWidth }}
      closedby={closedBy}
      aria-labelledby={labelledBy}
      aria-label={!labelledBy ? ariaLabel : undefined}
    >
      {isOpen ? children : null}
    </dialog>
  );
}
