// Modal cliente: autocomplete /empresas/{eid}/clientes + fallback texto livre.
import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import api from '../../../lib/api';
import type { Customer } from '../types';

type ClienteRow = {
  id: number;
  nome: string;
  documento: string | null;
  tipo_pessoa: 'pf' | 'pj';
  logradouro?: string | null;
  numero?: string | null;
  complemento?: string | null;
  bairro?: string | null;
  cidade?: string | null;
  uf?: string | null;
  cep?: string | null;
  codigo_municipio?: string | null;
};

export default function CustomerModal({
  empresaId,
  onClose,
  onSelect,
}: {
  empresaId: number;
  onClose: () => void;
  onSelect: (c: Customer) => void;
}) {
  const [q, setQ] = useState('');
  const [results, setResults] = useState<ClienteRow[]>([]);
  const [loading, setLoading] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const debRef = useRef<number | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    if (debRef.current) window.clearTimeout(debRef.current);
    const term = q.trim();
    if (term.length < 2) {
      setResults([]);
      return;
    }
    setLoading(true);
    debRef.current = window.setTimeout(async () => {
      try {
        const res = await api.get(`/empresas/${empresaId}/clientes`, {
          params: { q: term, situacao: 'ativo' },
        });
        setResults(Array.isArray(res.data) ? res.data : []);
      } catch {
        setResults([]);
      } finally {
        setLoading(false);
      }
    }, 300);
    return () => {
      if (debRef.current) window.clearTimeout(debRef.current);
    };
  }, [q, empresaId]);

  function commitLivre() {
    const nome = q.trim();
    if (!nome) return;
    onSelect({ tipo: 'livre', nome });
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/40 flex items-start justify-center p-4"
      onMouseDown={onClose}
    >
      <div
        className="bg-card rounded-2xl shadow-xl w-full max-w-xl mt-20 overflow-hidden"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-3 border-b border-line">
          <h3 className="m-0 text-base font-bold">Cliente da venda</h3>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg hover:bg-[color:var(--bg)] grid place-items-center text-muted"
          >
            <X size={16} />
          </button>
        </div>
        <div className="p-5">
          <input
            ref={inputRef}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && results.length === 0) {
                e.preventDefault();
                commitLivre();
              } else if (e.key === 'Enter' && results.length > 0) {
                e.preventDefault();
                const first = results[0];
                onSelect({ tipo: 'cadastrado', id: first.id, nome: first.nome, documento: first.documento, endereco: { logradouro: first.logradouro, numero: first.numero, complemento: first.complemento, bairro: first.bairro, cidade: first.cidade, uf: first.uf, cep: first.cep, codigo_municipio: first.codigo_municipio } });
              }
            }}
            placeholder="Nome ou CPF/CNPJ"
            className="w-full h-12 px-3.5 rounded-xl border-2 border-i9 bg-[color:var(--bg)] text-base outline-none"
            maxLength={120}
            autoComplete="off"
          />
          <div className="mt-3 max-h-80 overflow-auto">
            {loading && q.trim().length >= 2 && (
              <div className="text-sm text-muted py-3">Buscando…</div>
            )}
            {!loading && q.trim().length >= 2 && results.length === 0 && (
              <div className="text-sm text-muted py-3">
                Nenhum cliente cadastrado com esse termo. Enter grava como <b className="text-ink">texto livre</b>.
              </div>
            )}
            {results.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() =>
                  onSelect({ tipo: 'cadastrado', id: c.id, nome: c.nome, documento: c.documento, endereco: { logradouro: c.logradouro, numero: c.numero, complemento: c.complemento, bairro: c.bairro, cidade: c.cidade, uf: c.uf, cep: c.cep, codigo_municipio: c.codigo_municipio } })
                }
                className="w-full text-left px-3 py-2 rounded-lg hover:bg-i9-tint flex items-center gap-3"
              >
                <div className="w-9 h-9 rounded-full bg-i9-tint grid place-items-center text-i9 font-bold text-sm shrink-0">
                  {c.nome.charAt(0).toUpperCase()}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="font-semibold text-sm truncate">{c.nome}</div>
                  <div className="text-xs text-muted">
                    {c.tipo_pessoa === 'pf' ? 'PF' : 'PJ'} · {c.documento || '—'}
                  </div>
                </div>
              </button>
            ))}
          </div>
          {q.trim().length >= 2 && results.length > 0 && (
            <button
              type="button"
              onClick={commitLivre}
              className="mt-3 w-full text-left px-3 py-2 rounded-lg text-i9 font-semibold hover:bg-i9-tint"
            >
              Usar “{q.trim()}” como texto livre
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
