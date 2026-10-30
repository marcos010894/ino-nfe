// Mostra as últimas 4 seqs do grupo + "+N" se tiver mais. Highlight na última seq.
export default function SeqBadges({ seqs, isNew }: { seqs: number[]; isNew: boolean }) {
  // Mostra as 4 mais recentes (fim do array ordenado asc).
  const sorted = [...seqs].sort((a, b) => a - b);
  const extras = Math.max(0, sorted.length - 4);
  const show = sorted.slice(-4);
  const lastSeq = sorted[sorted.length - 1];
  return (
    <div className="flex flex-col items-start gap-0.5">
      {extras > 0 && (
        <span className="text-[10px] font-bold text-muted bg-[color:var(--bg)] border border-line rounded px-1">
          +{extras}
        </span>
      )}
      {show.map((s) => {
        const isLast = s === lastSeq;
        return (
          <span
            key={s}
            className={`text-[11px] font-bold rounded px-1.5 py-px whitespace-nowrap border ${
              isLast && isNew
                ? 'bg-i9 border-i9 text-white'
                : 'bg-[color:var(--bg)] border-line text-muted'
            }`}
          >
            {s}
          </span>
        );
      })}
    </div>
  );
}
