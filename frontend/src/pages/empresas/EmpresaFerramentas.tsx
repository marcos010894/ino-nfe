// Página Ferramentas da Empresa (NT 7 do mockup Cadastro v2):
// "Inutilizar faixa" sai do EmpresaForm e vira ferramenta separada.
// Entrada: /empresas/:id/ferramentas (ou /admin/empresas/:id/ferramentas).
//
// Hoje tem só o módulo de inutilização. Novos módulos (ex: "forçar renumerar",
// "re-sincronizar ACBr", "testar conexão") entram como novos cards aqui.
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, Loader2 } from 'lucide-react';
import api from '../../lib/api';

interface EmpresaResumo {
  id: number;
  razao_social: string;
  nome_fantasia?: string;
  cnpj?: string;
  serie_nfe: number;
  serie_nfce: number;
}

export default function EmpresaFerramentas() {
  const { id } = useParams();
  const [meIsAdmin, setMeIsAdmin] = useState<boolean | null>(null);
  const [empresa, setEmpresa] = useState<EmpresaResumo | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [erroCarregar, setErroCarregar] = useState('');

  const [modelo, setModelo] = useState<'55' | '65'>('55');
  const [numeroInicial, setNumeroInicial] = useState('');
  const [numeroFinal, setNumeroFinal] = useState('');
  const [justificativa, setJustificativa] = useState(
    'Correcao de sequencia por gap na numeracao do sistema emissor',
  );
  const [enviando, setEnviando] = useState(false);
  const [status, setStatus] = useState('');

  useEffect(() => {
    api
      .get('/auth/me')
      .then((r) => setMeIsAdmin(!!r.data?.is_admin))
      .catch(() => setMeIsAdmin(false));
  }, []);

  useEffect(() => {
    if (!id || meIsAdmin === null) return;
    const carregar = async () => {
      try {
        if (meIsAdmin) {
          const res = await api.get(`/admin/empresas/${id}`);
          setEmpresa({
            id: res.data.id,
            razao_social: res.data.razao_social,
            nome_fantasia: res.data.nome_fantasia,
            cnpj: res.data.cnpj,
            serie_nfe: res.data.serie_nfe ?? 1,
            serie_nfce: res.data.serie_nfce ?? 1,
          });
        } else {
          const res = await api.get('/empresas/');
          const emp = res.data.find((e: any) => e.id === Number(id));
          if (!emp) {
            setErroCarregar('Empresa não encontrada.');
            return;
          }
          setEmpresa({
            id: emp.id,
            razao_social: emp.razao_social,
            nome_fantasia: emp.nome_fantasia,
            cnpj: emp.cnpj,
            serie_nfe: emp.serie_nfe ?? 1,
            serie_nfce: emp.serie_nfce ?? 1,
          });
        }
      } catch (err: any) {
        setErroCarregar(err?.response?.data?.detail || 'Erro ao carregar empresa.');
      } finally {
        setCarregando(false);
      }
    };
    carregar();
  }, [id, meIsAdmin]);

  const handleInutilizar = async () => {
    if (!id || !empresa) return;
    const ini = Number(numeroInicial);
    const fin = Number(numeroFinal);
    if (!Number.isInteger(ini) || !Number.isInteger(fin) || ini < 1 || fin < ini) {
      setStatus('Faixa inválida — número final precisa ser ≥ inicial e ambos > 0.');
      return;
    }
    if (justificativa.trim().length < 15) {
      setStatus('Justificativa precisa ter no mínimo 15 caracteres.');
      return;
    }
    const CHUNK = 999;
    const total = fin - ini + 1;
    const lotes: Array<[number, number]> = [];
    for (let s = ini; s <= fin; s += CHUNK) {
      lotes.push([s, Math.min(s + CHUNK - 1, fin)]);
    }
    if (lotes.length > 5) {
      const ok = window.confirm(
        `Vou fazer ${lotes.length} chamadas SEFAZ (${total} números). Isso pode levar alguns minutos. Continuar?`,
      );
      if (!ok) return;
    }
    setEnviando(true);
    setStatus('');
    let sucesso = 0;
    let falha = 0;
    let ultimoErro = '';
    for (let i = 0; i < lotes.length; i++) {
      const [a, b] = lotes[i];
      setStatus(`Lote ${i + 1}/${lotes.length}: inutilizando ${a}–${b}...`);
      try {
        await api.post(`/empresas/${id}/notas/inutilizacoes`, {
          modelo,
          serie: modelo === '55' ? empresa.serie_nfe : empresa.serie_nfce,
          numero_inicial: a,
          numero_final: b,
          justificativa: justificativa.trim(),
        });
        sucesso++;
      } catch (err: any) {
        falha++;
        ultimoErro = err?.response?.data?.detail || err?.message || 'erro desconhecido';
      }
    }
    setEnviando(false);
    setStatus(
      falha === 0
        ? `✅ ${sucesso} lote(s) inutilizado(s) — ${total} números.`
        : `⚠️ Concluído com falhas: ${sucesso} ok, ${falha} erro. Último erro: ${ultimoErro}`,
    );
  };

  if (carregando) {
    return (
      <div className="p-6 flex items-center gap-2 text-neutral-500">
        <Loader2 className="animate-spin" size={16} /> Carregando empresa…
      </div>
    );
  }
  if (erroCarregar || !empresa) {
    return (
      <div className="p-6">
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {erroCarregar || 'Empresa não encontrada.'}
        </div>
        <Link to="/empresas" className="mt-4 inline-flex items-center gap-1 text-sm text-i9">
          <ArrowLeft size={14} /> Voltar
        </Link>
      </div>
    );
  }

  const voltarUrl = meIsAdmin ? '/admin/empresas' : '/empresas';

  return (
    <div className="p-6 max-w-4xl mx-auto">
      <Link
        to={voltarUrl}
        className="inline-flex items-center gap-1 text-sm text-i9 mb-3 hover:underline"
      >
        <ArrowLeft size={14} /> Voltar para empresas
      </Link>
      <header className="mb-5">
        <h1 className="text-2xl font-bold tracking-tight">
          Ferramentas · {empresa.nome_fantasia || empresa.razao_social}
        </h1>
        <p className="text-sm text-neutral-500 mt-1">
          Ações administrativas da empresa. Use com cuidado — algumas chamam a SEFAZ.
        </p>
      </header>

      <section className="rounded-xl border border-neutral-200 bg-white p-5 shadow-sm">
        <h2 className="text-lg font-bold mb-1">Inutilizar faixa de numeração</h2>
        <p className="text-sm text-neutral-500 mb-4">
          Preenche buracos na sequência de nNF da SEFAZ. A ação é permanente para
          cada (modelo, série, nNF) e visível no painel do contador.
        </p>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-xs font-bold text-neutral-500 uppercase">Modelo</span>
            <select
              value={modelo}
              onChange={(e) => setModelo(e.target.value as '55' | '65')}
              className="rounded-lg border border-neutral-300 bg-neutral-50 px-3 py-2 text-sm"
            >
              <option value="55">55 — NF-e</option>
              <option value="65">65 — NFC-e</option>
            </select>
            <small className="text-neutral-500">
              Série usada: {modelo === '55' ? empresa.serie_nfe : empresa.serie_nfce}
            </small>
          </label>

          <label className="flex flex-col gap-1 text-sm">
            <span className="text-xs font-bold text-neutral-500 uppercase">Número inicial</span>
            <input
              type="number"
              min={1}
              value={numeroInicial}
              onChange={(e) => setNumeroInicial(e.target.value)}
              className="rounded-lg border border-neutral-300 bg-neutral-50 px-3 py-2 text-sm font-mono"
              placeholder="Ex: 100"
            />
          </label>

          <label className="flex flex-col gap-1 text-sm">
            <span className="text-xs font-bold text-neutral-500 uppercase">Número final</span>
            <input
              type="number"
              min={1}
              value={numeroFinal}
              onChange={(e) => setNumeroFinal(e.target.value)}
              className="rounded-lg border border-neutral-300 bg-neutral-50 px-3 py-2 text-sm font-mono"
              placeholder="Ex: 150"
            />
          </label>
        </div>

        <label className="flex flex-col gap-1 text-sm mt-3">
          <span className="text-xs font-bold text-neutral-500 uppercase">
            Justificativa (mín. 15 caracteres)
          </span>
          <textarea
            rows={3}
            value={justificativa}
            onChange={(e) => setJustificativa(e.target.value)}
            className="rounded-lg border border-neutral-300 bg-neutral-50 px-3 py-2 text-sm"
          />
        </label>

        <div className="mt-4 flex items-center gap-3">
          <button
            type="button"
            onClick={handleInutilizar}
            disabled={enviando}
            className="inline-flex items-center gap-2 rounded-lg bg-i9 px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
          >
            {enviando && <Loader2 className="animate-spin" size={14} />}
            {enviando ? 'Enviando…' : 'Inutilizar faixa'}
          </button>
          {status && (
            <span className="text-sm text-neutral-700 whitespace-pre-wrap">{status}</span>
          )}
        </div>
      </section>
    </div>
  );
}
