// V1.2 Caixa · base de modal — div overlay + div modal com classes cx-* que o
// CSS do spec espera (.cx-overlay / .cx-modal / .cx-m-head / .cx-m-body / .cx-m-foot).
// Foi evitado `<dialog>` nativo porque o backdrop dele não combina com o CSS
// (que usa .cx-overlay em position:fixed) e quirks de showModal() escondem o
// modal em alguns navegadores quando o CSS espera elementos dentro de overlay.

import { useEffect, type ReactNode } from 'react';

export type ModalShellProps = {
  open: boolean;
  onClose: () => void;
  titulo: string;
  sub?: string;
  children: ReactNode;
  foot?: ReactNode;
  wide?: boolean;
};

export function ModalShell({
  open,
  onClose,
  titulo,
  sub,
  children,
  foot,
  wide,
}: ModalShellProps) {
  // Esc fecha. Also trava scroll do body enquanto o modal tá aberto.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="cx-overlay"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="cx-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="cx-title"
        style={wide ? { width: 'min(760px, 100%)' } : undefined}
      >
        <div className="cx-m-head">
          <div>
            <h2 id="cx-title">{titulo}</h2>
            {sub && <span className="cx-steps">{sub}</span>}
          </div>
          <button
            type="button"
            className="cx-del"
            aria-label="Fechar"
            onClick={onClose}
          >
            ✕
          </button>
        </div>
        <div className="cx-m-body">{children}</div>
        {foot && <div className="cx-m-foot">{foot}</div>}
      </div>
    </div>
  );
}
