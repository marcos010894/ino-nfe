// Rodapé com atalhos. V1 só F10 e Esc.
export default function KeysFooter() {
  return (
    <div className="flex items-center justify-center gap-4 px-3 py-1.5 bg-[color:var(--bg)] border-t border-line text-xs text-muted shrink-0">
      <Key k="F10" label="Finalizar venda" />
      <Key k="Esc" label="Cancelar / limpar busca" />
      <Key k="↑ ↓ Enter" label="Navegar busca" />
    </div>
  );
}

function Key({ k, label }: { k: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <kbd className="font-mono font-bold text-[10px] bg-card border border-line rounded px-1.5 py-0.5 text-ink">
        {k}
      </kbd>
      {label}
    </span>
  );
}
