import { useState, useEffect } from 'react';
import { useNavigate, useParams, Link } from 'react-router-dom';
import {
  ArrowLeft, Save, UploadCloud, Loader2, Zap, RefreshCw, Hash,
  Eye, EyeOff, Copy, Check,
} from 'lucide-react';

import api from '../../lib/api';
import { formatCNPJ, formatCEP, unformat } from '../../lib/formatters';

// Backend serializa datetime UTC sem 'Z'; anexamos pra JS interpretar direito.
const parseUTC = (iso: string) =>
  new Date(/[Zz]$|[+-]\d{2}:?\d{2}$/.test(iso) ? iso : iso + 'Z');

const isoToDateInput = (iso?: string | null) => {
  if (!iso) return '';
  const d = parseUTC(iso);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

const fmtDataInputBR = (iso?: string | null) => {
  if (!iso) return '';
  return parseUTC(iso).toLocaleDateString('pt-BR');
};

// Toggle Liberada/Bloqueada — visual estilo protótipo.
const SwitchLiberada = ({ liberada, onChange }: { liberada: boolean; onChange: (v: boolean) => void }) => (
  <button
    type="button"
    onClick={() => onChange(!liberada)}
    className={`inline-flex items-center gap-2 select-none`}
    aria-pressed={liberada}
  >
    <span
      className={`inline-block w-9 h-5 rounded-full transition-colors ${liberada ? 'bg-emerald-500' : 'bg-neutral-400'} relative`}
    >
      <span
        className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white transition-transform ${liberada ? 'translate-x-4' : ''}`}
      />
    </span>
    <span className={`text-sm font-bold ${liberada ? 'text-emerald-600' : 'text-red-500'}`}>
      {liberada ? 'Liberada' : 'Bloqueada'}
    </span>
  </button>
);


export default function EmpresaForm() {
  const { id } = useParams();
  const navigate = useNavigate();
  const isEditing = Boolean(id);

  // Sabe se estamos operando como master (mostra bloco "Acesso do cliente" + Token)
  const [meIsAdmin, setMeIsAdmin] = useState<boolean | null>(null);
  useEffect(() => {
    api.get('/auth/me').then(r => setMeIsAdmin(!!r.data?.is_admin)).catch(() => setMeIsAdmin(false));
  }, []);

  const [formData, setFormData] = useState({
    razao_social: '',
    nome_fantasia: '',
    cnpj: '',
    inscricao_estadual: '',
    cep: '',
    logradouro: '',
    numero: '',
    bairro: '',
    cidade: '',
    uf: '',
    // IBGE 7 dígitos — auto-populado via ViaCEP (`ibge`) ou BrasilAPI CNPJ.
    // Sem isso o ACBr/SEFAZ rejeita emissão com cStat 271.
    codigo_municipio: '',
    contato_telefone: '',
    contato_email: '',
    regime_tributario: 'Simples Nacional',
    csc_id: '',
    csc_token: '',
    serie_nfe: 1,
    serie_nfce: 1,
    // Migração de ERP: número inicial da série. Vazio = começa em 1.
    proximo_nnf_inicial_nfe: '' as string | number | null,
    proximo_nnf_inicial_nfce: '' as string | number | null,
    // Novo (admin): metadado livre pra cruzar com o InnoSystem/ERP.
    codigo_cliente_innosystem: '',
    // Novo (admin): flag bloqueada da empresa (aparece como Situação "Liberada/Bloqueada")
    bloqueada: false,
  });

  // Bloco "Acesso do cliente" — só mostrado quando admin.
  const [donoEmail, setDonoEmail] = useState('');
  const [donoNome, setDonoNome] = useState('');
  const [donoSenha, setDonoSenha] = useState('');
  const [donoConfirma, setDonoConfirma] = useState('');
  const [mostrarSenha, setMostrarSenha] = useState(false);
  const [dataInicio, setDataInicio] = useState<string>(''); // yyyy-mm-dd
  const [tokenIntegracao, setTokenIntegracao] = useState<string>('');
  const [copiado, setCopiado] = useState(false);

  const [certFile, setCertFile] = useState<File | null>(null);
  const [certSenha, setCertSenha] = useState('');
  const [certMetaExibido, setCertMetaExibido] = useState<{
    vencimento?: string; emissor?: string; sujeito?: string;
  } | null>(null);
  const [certAtivo, setCertAtivo] = useState(false);

  const [loading, setLoading] = useState(isEditing);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');

  // Preview do próximo nNF (calculado live pelo backend).
  const [proximoNfe, setProximoNfe] = useState<{ numero: number; serie: number; fonte: string } | null>(null);
  const [proximoNfce, setProximoNfce] = useState<{ numero: number; serie: number; fonte: string } | null>(null);
  const [carregandoProximo, setCarregandoProximo] = useState(false);

  async function recarregarProximos() {
    if (!isEditing || !id) return;
    setCarregandoProximo(true);
    try {
      const [r55, r65] = await Promise.all([
        api.get(`/empresas/${id}/notas/proximo-numero`, { params: { modelo: 55 } }),
        api.get(`/empresas/${id}/notas/proximo-numero`, { params: { modelo: 65 } }),
      ]);
      setProximoNfe({ numero: r55.data.proximo_numero, serie: r55.data.serie, fonte: r55.data.fonte });
      setProximoNfce({ numero: r65.data.proximo_numero, serie: r65.data.serie, fonte: r65.data.fonte });
    } catch {
      // silencioso — se falhar é só mostrar "—"
    } finally {
      setCarregandoProximo(false);
    }
  }

  useEffect(() => { recarregarProximos(); }, [isEditing, id]);

  // Inutilização de faixa de numeração (Etapa G do MVP).
  const [inutModelo, setInutModelo] = useState<'55' | '65'>('55');
  const [inutIni, setInutIni] = useState<string>('');
  const [inutFin, setInutFin] = useState<string>('');
  const [inutJust, setInutJust] = useState<string>('Correcao de sequencia por gap na numeracao do sistema emissor');
  const [inutLoading, setInutLoading] = useState(false);
  const [inutStatus, setInutStatus] = useState<string>('');

  // Carrega dados existentes. Admin usa /admin/empresas/{id} (traz dono+token);
  // cliente normal usa /empresas/ e faz find.
  useEffect(() => {
    if (!isEditing || meIsAdmin === null) return;

    const carregar = async () => {
      try {
        if (meIsAdmin) {
          const res = await api.get(`/admin/empresas/${id}`);
          const emp = res.data;
          setFormData(prev => ({
            ...prev,
            razao_social: emp.razao_social || '',
            nome_fantasia: emp.nome_fantasia || '',
            cnpj: formatCNPJ(emp.cnpj || ''),
            inscricao_estadual: emp.inscricao_estadual || '',
            cep: formatCEP(emp.cep || ''),
            logradouro: emp.logradouro || '',
            numero: emp.numero || '',
            bairro: emp.bairro || '',
            cidade: emp.cidade || '',
            uf: emp.uf || '',
            codigo_municipio: emp.codigo_municipio || '',
            contato_telefone: emp.contato_telefone || '',
            contato_email: emp.contato_email || '',
            regime_tributario: emp.regime_tributario || 'Simples Nacional',
            csc_id: emp.csc_id || '',
            csc_token: '', // nunca vem do backend
            serie_nfe: emp.serie_nfe ?? 1,
            serie_nfce: emp.serie_nfce ?? 1,
            proximo_nnf_inicial_nfe: emp.proximo_nnf_inicial_nfe ?? '',
            proximo_nnf_inicial_nfce: emp.proximo_nnf_inicial_nfce ?? '',
            codigo_cliente_innosystem: emp.codigo_cliente_innosystem || '',
            bloqueada: !!emp.bloqueada,
          }));
          setDonoEmail(emp.dono?.email || '');
          setDonoNome(emp.dono?.nome || '');
          setTokenIntegracao(emp.dono?.token_integracao || '');
          setDataInicio(isoToDateInput(emp.criado_em));
          setCertAtivo(!!emp.tem_certificado);
          setCertMetaExibido({
            vencimento: emp.certificado_vencimento || undefined,
            emissor: emp.certificado_emissor || undefined,
            sujeito: emp.certificado_sujeito || undefined,
          });
        } else {
          const res = await api.get('/empresas/');
          const emp = res.data.find((e: any) => e.id === Number(id));
          if (!emp) { navigate('/empresas'); return; }
          setFormData(prev => ({
            ...prev,
            ...emp,
            cnpj: formatCNPJ(emp.cnpj || ''),
            cep: formatCEP(emp.cep || ''),
            csc_token: '',
          }));
          setCertAtivo(!!emp.has_certificado);
          setCertMetaExibido({
            vencimento: emp.certificado_vencimento || undefined,
            emissor: emp.certificado_emissor || undefined,
            sujeito: emp.certificado_sujeito || undefined,
          });
        }
      } catch (err: any) {
        setErro(err?.response?.data?.detail || 'Erro ao carregar empresa.');
      } finally {
        setLoading(false);
      }
    };

    carregar();
  }, [id, meIsAdmin]); // eslint-disable-line react-hooks/exhaustive-deps

  // No modo "nova empresa" (não editing), data início pré-preenchida com hoje.
  useEffect(() => {
    if (!isEditing) {
      const d = new Date();
      setDataInicio(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`);
    }
  }, [isEditing]);

  const [buscandoCnpj, setBuscandoCnpj] = useState(false);
  const [buscandoCep, setBuscandoCep] = useState(false);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    setFormData({ ...formData, [e.target.name]: e.target.value });
  };

  const handleCnpjChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = formatCNPJ(e.target.value);
    setFormData(prev => ({ ...prev, cnpj: val }));
    if (val.length === 18 && !isEditing) {
      buscarCnpj(val);
    }
  };

  const handleCepChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = formatCEP(e.target.value);
    setFormData(prev => ({ ...prev, cep: val }));
    if (val.length === 9) {
      buscarCep(val);
    }
  };

  const buscarCnpj = async (cnpjFormatado: string) => {
    const limpo = unformat(cnpjFormatado);
    if (limpo.length !== 14) return;
    setBuscandoCnpj(true);
    try {
      const res = await fetch(`https://brasilapi.com.br/api/cnpj/v1/${limpo}`);
      if (res.ok) {
        const data = await res.json();
        setFormData(prev => ({
          ...prev,
          razao_social: data.razao_social || prev.razao_social,
          nome_fantasia: data.nome_fantasia || data.razao_social || prev.nome_fantasia,
          cep: data.cep ? formatCEP(data.cep.toString()) : prev.cep,
          logradouro: data.logradouro || prev.logradouro,
          numero: data.numero || prev.numero,
          bairro: data.bairro || prev.bairro,
          cidade: data.municipio || prev.cidade,
          uf: data.uf || prev.uf,
          // IBGE 7 dígitos — sem isso o ACBr/SEFAZ rejeita (cStat 271).
          codigo_municipio: (data.codigo_municipio_ibge?.toString()
            || data.codigo_municipio?.toString()
            || prev.codigo_municipio),
        }));
      }
    } catch (err) {
      console.error('Erro ao buscar CNPJ', err);
    } finally {
      setBuscandoCnpj(false);
    }
  };

  const buscarCep = async (cepFormatado: string) => {
    const limpo = unformat(cepFormatado);
    if (limpo.length !== 8) return;
    setBuscandoCep(true);
    try {
      const res = await fetch(`https://viacep.com.br/ws/${limpo}/json/`);
      if (res.ok) {
        const data = await res.json();
        if (!data.erro) {
          setFormData(prev => ({
            ...prev,
            logradouro: data.logradouro || prev.logradouro,
            bairro: data.bairro || prev.bairro,
            cidade: data.localidade || prev.cidade,
            uf: data.uf || prev.uf,
            // ViaCEP devolve `ibge` 7 dígitos — exigido pelo ACBr/SEFAZ (cStat 271).
            codigo_municipio: (data.ibge?.toString() || prev.codigo_municipio),
          }));
        }
      }
    } catch (err) {
      console.error('Erro ao buscar CEP', err);
    } finally {
      setBuscandoCep(false);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      setCertFile(e.target.files[0]);
    }
  };

  const copiarToken = async () => {
    if (!tokenIntegracao) return;
    try {
      await navigator.clipboard.writeText(tokenIntegracao);
      setCopiado(true);
      setTimeout(() => setCopiado(false), 1500);
    } catch {
      // fallback silencioso
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErro('');

    // Validação senha admin ao criar
    if (meIsAdmin && !isEditing) {
      if (!donoEmail) { setErro('Informe o e-mail do cliente.'); return; }
      if (!donoSenha || donoSenha.length < 6) { setErro('Senha do cliente é obrigatória (mín. 6 caracteres).'); return; }
      if (donoSenha !== donoConfirma) { setErro('Senha e confirmação não coincidem.'); return; }
    }
    if (meIsAdmin && isEditing && donoSenha) {
      if (donoSenha.length < 6) { setErro('Senha nova deve ter no mínimo 6 caracteres.'); return; }
      if (donoSenha !== donoConfirma) { setErro('Senha e confirmação não coincidem.'); return; }
    }

    setSalvando(true);
    try {
      let empresaId = id;

      // Payload base — comum admin/cliente (limpo de máscaras)
      const dataToSave: any = {
        razao_social: formData.razao_social,
        nome_fantasia: formData.nome_fantasia,
        cnpj: unformat(formData.cnpj),
        inscricao_estadual: formData.inscricao_estadual || null,
        cep: unformat(formData.cep) || null,
        logradouro: formData.logradouro || null,
        numero: formData.numero || null,
        bairro: formData.bairro || null,
        cidade: formData.cidade || null,
        uf: formData.uf || null,
        codigo_municipio: formData.codigo_municipio || null,
        contato_telefone: formData.contato_telefone || null,
        contato_email: formData.contato_email || null,
        regime_tributario: formData.regime_tributario,
        csc_id: formData.csc_id || null,
        // csc_token: só envia se preenchido (backend trata "não alterar" quando vazio)
        serie_nfe: Number(formData.serie_nfe) || 1,
        serie_nfce: Number(formData.serie_nfce) || 1,
        proximo_nnf_inicial_nfe: formData.proximo_nnf_inicial_nfe ? Number(formData.proximo_nnf_inicial_nfe) : null,
        proximo_nnf_inicial_nfce: formData.proximo_nnf_inicial_nfce ? Number(formData.proximo_nnf_inicial_nfce) : null,
      };
      if (formData.csc_token) dataToSave.csc_token = formData.csc_token;

      // Extras só do admin
      if (meIsAdmin) {
        dataToSave.codigo_cliente_innosystem = formData.codigo_cliente_innosystem || null;
        dataToSave.bloqueada = !!formData.bloqueada;
        if (isEditing) {
          if (donoEmail) dataToSave.dono_email = donoEmail;
          if (donoNome) dataToSave.dono_nome = donoNome;
          if (donoSenha) dataToSave.dono_senha = donoSenha;
        } else {
          dataToSave.dono_email = donoEmail;
          dataToSave.dono_senha = donoSenha;
          if (donoNome) dataToSave.dono_nome = donoNome;
        }
      }

      // Escolhe rota admin vs cliente
      const rotaBase = meIsAdmin ? '/admin/empresas' : '/empresas/';
      if (isEditing) {
        const url = meIsAdmin ? `${rotaBase}/${id}` : `${rotaBase}${id}`;
        await api.put(url, dataToSave);
      } else {
        const res = await api.post(rotaBase, dataToSave);
        empresaId = res.data.id;
        // Admin: capturar token gerado do dono novo pro cliente já ver
        if (meIsAdmin && res.data?.dono?.token_integracao) {
          setTokenIntegracao(res.data.dono.token_integracao);
        }
      }

      // Upload cert (mesma rota — já tem admin bypass)
      if (certFile && certSenha && empresaId) {
        const formDataUpload = new FormData();
        formDataUpload.append('file', certFile);
        formDataUpload.append('senha', certSenha);
        await api.post(`/empresas/${empresaId}/certificado`, formDataUpload, {
          headers: { 'Content-Type': 'multipart/form-data' },
        });
      }

      navigate(meIsAdmin ? '/admin/empresas' : '/empresas');
    } catch (err: any) {
      if (err.response?.data?.detail) {
        if (Array.isArray(err.response.data.detail)) {
          setErro(err.response.data.detail.map((e: any) => `${e.loc.join('.')}: ${e.msg}`).join(' | '));
        } else {
          setErro(err.response.data.detail);
        }
      } else {
        setErro('Erro ao salvar os dados.');
      }
    } finally {
      setSalvando(false);
    }
  };

  const [sincronizandoAcbr, setSincronizandoAcbr] = useState(false);
  const [acbrStatusMsg, setAcbrStatusMsg] = useState('');

  const handleInutilizar = async () => {
    if (!id) return;
    const ini = Number(inutIni);
    const fin = Number(inutFin);
    if (!Number.isInteger(ini) || !Number.isInteger(fin) || ini < 1 || fin < ini) {
      setInutStatus('Faixa inválida — número final precisa ser ≥ inicial e ambos > 0.');
      return;
    }
    if (inutJust.trim().length < 15) {
      setInutStatus('Justificativa precisa ter no mínimo 15 caracteres.');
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
        `Vou fazer ${lotes.length} chamadas SEFAZ (${total} números). Isso pode levar alguns minutos. Continuar?`
      );
      if (!ok) return;
    }
    setInutLoading(true);
    setInutStatus('');
    let sucesso = 0;
    let falha = 0;
    let ultimoErro = '';
    for (let i = 0; i < lotes.length; i++) {
      const [a, b] = lotes[i];
      setInutStatus(`Lote ${i + 1}/${lotes.length}: inutilizando ${a}–${b}...`);
      try {
        await api.post(`/empresas/${id}/notas/inutilizacoes`, {
          modelo: inutModelo,
          serie: inutModelo === '55' ? Number(formData.serie_nfe) || 1 : Number(formData.serie_nfce) || 1,
          numero_inicial: a,
          numero_final: b,
          justificativa: inutJust.trim(),
        });
        sucesso++;
      } catch (err: any) {
        falha++;
        ultimoErro = err?.response?.data?.detail || err?.message || 'erro desconhecido';
      }
    }
    setInutLoading(false);
    setInutStatus(
      falha === 0
        ? `✅ ${sucesso} lote(s) inutilizado(s) — ${total} números.`
        : `⚠️ Concluído com falhas: ${sucesso} ok, ${falha} erro. Último erro: ${ultimoErro}`
    );
  };

  const handleSincronizarAcbr = async () => {
    if (!id) return;
    setSincronizandoAcbr(true);
    setAcbrStatusMsg('');
    try {
      const res = await api.post(`/empresas/${id}/sincronizar-acbr`);
      setAcbrStatusMsg(res.data.acbr_ultimo_status || 'Sincronizado com sucesso com ACBr!');
    } catch (err: any) {
      const detail = err?.response?.data?.detail;
      setAcbrStatusMsg(
        typeof detail === 'string'
          ? detail
          : detail
            ? JSON.stringify(detail)
            : 'Erro ao comunicar com a ACBr API.'
      );
    } finally {
      setSincronizandoAcbr(false);
    }
  };

  if (loading || meIsAdmin === null) return <div className="p-8 text-center text-muted font-bold">Carregando...</div>;

  const tituloTopo = isEditing
    ? `${formData.nome_fantasia || formData.razao_social || 'Empresa'} · #${id}`
    : 'Nova Empresa';
  const voltarPara = meIsAdmin ? '/admin/empresas' : '/empresas';

  return (
    <div>
      <div className="flex items-center gap-4 mb-6">
        <Link to={voltarPara} className="text-muted hover:text-ink transition-colors">
          <ArrowLeft size={20} />
        </Link>
        <div className="flex-1 flex items-center justify-between">
          <h1 className="text-2xl font-extrabold tracking-tight uppercase">{tituloTopo}</h1>
          {isEditing && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleSincronizarAcbr}
                disabled={sincronizandoAcbr}
                className="bg-blue-500/10 border border-blue-500/30 text-blue-400 font-bold px-3 py-2 rounded-lg text-sm hover:bg-blue-500/20 transition-colors flex items-center gap-1.5"
              >
                {sincronizandoAcbr ? <Loader2 size={16} className="animate-spin" /> : <Zap size={16} />}
                Testar & Sincronizar ACBr
              </button>
              <Link
                to={`/empresas/${id}/regras`}
                className="bg-line-soft border border-line text-ink font-bold px-4 py-2 rounded-lg text-sm hover:bg-i9-tint hover:border-i9 hover:text-i9 transition-colors"
              >
                Ver Regras Fiscais
              </Link>
            </div>
          )}
        </div>
      </div>

      <form onSubmit={handleSubmit} className="flex flex-col gap-6">
        {erro && (
          <div className="bg-warn-tint text-warn p-3 rounded-lg text-sm font-semibold border border-[#f0c9c4]">
            {erro}
          </div>
        )}

        {acbrStatusMsg && (() => {
          const isErro = /erro|rejeit|falh/i.test(acbrStatusMsg);
          const cls = isErro
            ? 'bg-red-500/10 text-red-400 border-red-500/30'
            : 'bg-blue-500/10 text-blue-400 border-blue-500/30';
          return (
            <div className={`${cls} border p-3 rounded-lg text-sm font-semibold flex items-start gap-2`}>
              <Zap size={16} className="mt-0.5 flex-shrink-0" />
              <span>{acbrStatusMsg}</span>
            </div>
          );
        })()}

        {/* Bloco: Dados Gerais (+ Acesso do cliente quando admin) */}
        <div className="bg-card border border-line rounded-DEFAULT shadow p-6">
          <h2 className="text-sm font-bold text-i9 uppercase tracking-wider mb-4 border-b border-line pb-2">Dados Gerais</h2>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-bold text-muted uppercase">Razão Social *</label>
              <input name="razao_social" value={formData.razao_social} onChange={handleChange} required className="bg-field border border-line rounded-lg px-3 py-2 text-sm focus:border-i9 focus:ring-1 focus:ring-i9 outline-none" />
            </div>
            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-bold text-muted uppercase">Nome Fantasia *</label>
              <input name="nome_fantasia" value={formData.nome_fantasia} onChange={handleChange} required className="bg-field border border-line rounded-lg px-3 py-2 text-sm focus:border-i9 focus:ring-1 focus:ring-i9 outline-none" />
            </div>
            <div className="flex flex-col gap-1.5 relative">
              <label className="text-xs font-bold text-muted uppercase">CNPJ *</label>
              <div className="relative">
                <input name="cnpj" value={formData.cnpj} onChange={handleCnpjChange} required className="w-full bg-field border border-line rounded-lg px-3 py-2 text-sm font-mono focus:border-i9 focus:ring-1 focus:ring-i9 outline-none" placeholder="00.000.000/0000-00" />
                {buscandoCnpj && <Loader2 size={16} className="absolute right-3 top-2.5 text-muted animate-spin" />}
              </div>
            </div>
            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-bold text-muted uppercase">Inscrição Estadual</label>
              <input name="inscricao_estadual" value={formData.inscricao_estadual} onChange={handleChange} className="bg-field border border-line rounded-lg px-3 py-2 text-sm focus:border-i9 focus:ring-1 focus:ring-i9 outline-none" />
            </div>
          </div>

          {/* Sub-bloco: Acesso do cliente (admin only) */}
          {meIsAdmin && (
            <div className="mt-6 pt-4 border-t border-dashed border-line">
              <div className="text-sm font-bold text-ink mb-3 flex items-center gap-2">
                Acesso do cliente
                <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-400 text-black font-extrabold tracking-wide">NOVO</span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="flex flex-col gap-1.5">
                  <label className="text-xs font-bold text-muted uppercase">E-mail *</label>
                  <input
                    type="email"
                    value={donoEmail}
                    onChange={(e) => setDonoEmail(e.target.value)}
                    required
                    autoComplete="off"
                    placeholder="cliente@loja.com.br"
                    className="bg-field border border-line rounded-lg px-3 py-2 text-sm focus:border-i9 focus:ring-1 focus:ring-i9 outline-none"
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <label className="text-xs font-bold text-muted uppercase">
                    Senha {isEditing ? '' : '*'}
                  </label>
                  <div className="relative">
                    <input
                      type={mostrarSenha ? 'text' : 'password'}
                      value={donoSenha}
                      onChange={(e) => setDonoSenha(e.target.value)}
                      autoComplete="new-password"
                      placeholder={isEditing ? 'Deixe em branco para manter' : 'Mínimo 6 caracteres'}
                      className="w-full bg-field border border-line rounded-lg px-3 py-2 pr-9 text-sm focus:border-i9 focus:ring-1 focus:ring-i9 outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setMostrarSenha(v => !v)}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-muted hover:text-ink"
                      tabIndex={-1}
                    >
                      {mostrarSenha ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  </div>
                </div>
                <div className="flex flex-col gap-1.5">
                  <label className="text-xs font-bold text-muted uppercase">
                    Confirmar Senha {isEditing ? '' : '*'}
                  </label>
                  <input
                    type={mostrarSenha ? 'text' : 'password'}
                    value={donoConfirma}
                    onChange={(e) => setDonoConfirma(e.target.value)}
                    autoComplete="new-password"
                    placeholder={isEditing ? 'Deixe em branco para manter' : 'Repita a senha'}
                    className="bg-field border border-line rounded-lg px-3 py-2 text-sm focus:border-i9 focus:ring-1 focus:ring-i9 outline-none"
                  />
                </div>
                <div className="text-[11px] text-muted md:col-span-3 -mt-2">
                  {isEditing
                    ? 'Na edição a senha nunca é exibida: deixe em branco para manter a atual.'
                    : 'A senha e a confirmação precisam ser iguais.'}
                </div>

                <div className="flex flex-col gap-1.5">
                  <label className="text-xs font-bold text-muted uppercase">Data Início *</label>
                  <input
                    type="date"
                    value={dataInicio}
                    onChange={(e) => setDataInicio(e.target.value)}
                    className="bg-field border border-line rounded-lg px-3 py-2 text-sm focus:border-i9 focus:ring-1 focus:ring-i9 outline-none"
                    disabled={isEditing}
                    title={isEditing ? 'Data de criação — não editável' : ''}
                  />
                  <span className="text-[11px] text-muted">
                    {isEditing ? `Cadastrada em ${fmtDataInputBR(dataInicio.replace(/-/g, '/'))}` : 'Preenchida automaticamente com a data do cadastro.'}
                  </span>
                </div>
                <div className="flex flex-col gap-1.5">
                  <label className="text-xs font-bold text-muted uppercase">Situação</label>
                  <div className="h-[38px] flex items-center">
                    <SwitchLiberada
                      liberada={!formData.bloqueada}
                      onChange={(v) => setFormData(prev => ({ ...prev, bloqueada: !v }))}
                    />
                  </div>
                  <span className="text-[11px] text-muted">Bloqueada = a API fiscal recusa as emissões desta empresa.</span>
                </div>
                <div className="flex flex-col gap-1.5">
                  <label className="text-xs font-bold text-muted uppercase">Integrado ao Acesso</label>
                  <input
                    name="codigo_cliente_innosystem"
                    value={formData.codigo_cliente_innosystem}
                    onChange={handleChange}
                    placeholder="Ex.: 150"
                    className="bg-field border border-line rounded-lg px-3 py-2 text-sm focus:border-i9 focus:ring-1 focus:ring-i9 outline-none"
                  />
                  <span className="text-[11px] text-muted">Código do cliente no InnoSystem (ex.: Jade Semijoias = 150).</span>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Bloco: Endereço & Contato */}
        <div className="bg-card border border-line rounded-DEFAULT shadow p-6">
          <h2 className="text-sm font-bold text-i9 uppercase tracking-wider mb-4 border-b border-line pb-2">Endereço & Contato</h2>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            <div className="flex flex-col gap-1.5 md:col-span-1 relative">
              <label className="text-xs font-bold text-muted uppercase">CEP</label>
              <div className="relative">
                <input name="cep" value={formData.cep} onChange={handleCepChange} className="w-full bg-field border border-line rounded-lg px-3 py-2 text-sm font-mono focus:border-i9 outline-none" placeholder="00000-000" />
                {buscandoCep && <Loader2 size={16} className="absolute right-3 top-2.5 text-muted animate-spin" />}
              </div>
            </div>
            <div className="flex flex-col gap-1.5 md:col-span-2">
              <label className="text-xs font-bold text-muted uppercase">Logradouro</label>
              <input name="logradouro" value={formData.logradouro} onChange={handleChange} className="bg-field border border-line rounded-lg px-3 py-2 text-sm focus:border-i9 outline-none" />
            </div>
            <div className="flex flex-col gap-1.5 md:col-span-1">
              <label className="text-xs font-bold text-muted uppercase">Número</label>
              <input name="numero" value={formData.numero} onChange={handleChange} className="bg-field border border-line rounded-lg px-3 py-2 text-sm focus:border-i9 outline-none" />
            </div>
            <div className="flex flex-col gap-1.5 md:col-span-2">
              <label className="text-xs font-bold text-muted uppercase">Bairro</label>
              <input name="bairro" value={formData.bairro} onChange={handleChange} className="bg-field border border-line rounded-lg px-3 py-2 text-sm focus:border-i9 outline-none" />
            </div>
            <div className="flex flex-col gap-1.5 md:col-span-1">
              <label className="text-xs font-bold text-muted uppercase">Cidade</label>
              <input name="cidade" value={formData.cidade} onChange={handleChange} className="bg-field border border-line rounded-lg px-3 py-2 text-sm focus:border-i9 outline-none" />
            </div>
            <div className="flex flex-col gap-1.5 md:col-span-1">
              <label className="text-xs font-bold text-muted uppercase">UF</label>
              <input name="uf" value={formData.uf} onChange={handleChange} className="bg-field border border-line rounded-lg px-3 py-2 text-sm focus:border-i9 outline-none" />
            </div>
          </div>
        </div>

        {/* Bloco: Fiscal e Certificado */}
        <div className="bg-card border border-line rounded-DEFAULT shadow p-6">
          <h2 className="text-sm font-bold text-i9 uppercase tracking-wider mb-4 border-b border-line pb-2">Fiscal & Certificado Digital</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">

            <div className="flex flex-col gap-4">
              <div className="flex flex-col gap-1.5">
                <label className="text-xs font-bold text-muted uppercase">Regime Tributário</label>
                <select name="regime_tributario" value={formData.regime_tributario} onChange={handleChange} className="bg-field border border-line rounded-lg px-3 py-2 text-sm focus:border-i9 outline-none">
                  <option value="Simples Nacional">Simples Nacional</option>
                  <option value="Lucro Presumido">Lucro Presumido</option>
                  <option value="Lucro Real">Lucro Real</option>
                </select>
              </div>
              <div className="flex flex-col gap-1.5">
                <label className="text-xs font-bold text-muted uppercase">CSC ID (NFC-e)</label>
                <input name="csc_id" value={formData.csc_id} onChange={handleChange} className="bg-field border border-line rounded-lg px-3 py-2 text-sm focus:border-i9 outline-none" placeholder="Ex: 000001" />
              </div>
              <div className="flex flex-col gap-1.5">
                <label className="text-xs font-bold text-muted uppercase">CSC Token</label>
                <input name="csc_token" type="password" value={formData.csc_token} onChange={handleChange} className="bg-field border border-line rounded-lg px-3 py-2 text-sm focus:border-i9 outline-none" placeholder={isEditing ? '(Apenas se quiser alterar)' : 'Token SEFAZ'} />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="flex flex-col gap-1.5">
                  <label className="text-xs font-bold text-muted uppercase">Série NF-e (55)</label>
                  <input
                    name="serie_nfe"
                    type="number"
                    min={1}
                    max={999}
                    value={formData.serie_nfe}
                    onChange={handleChange}
                    className="bg-field border border-line rounded-lg px-3 py-2 text-sm focus:border-i9 outline-none"
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <label className="text-xs font-bold text-muted uppercase">Série NFC-e (65)</label>
                  <input
                    name="serie_nfce"
                    type="number"
                    min={1}
                    max={999}
                    value={formData.serie_nfce}
                    onChange={handleChange}
                    className="bg-field border border-line rounded-lg px-3 py-2 text-sm focus:border-i9 outline-none"
                  />
                </div>
              </div>
              <div className="text-[11px] text-muted -mt-2">
                Trocar a série reinicia a numeração (nNF) do zero nessa série. Útil para
                abandonar séries com gaps na sequência sem precisar inutilizar cada número.
              </div>

              {isEditing && (
                <div className="bg-white border border-line rounded-lg p-3 flex flex-col gap-2">
                  <div className="flex items-center justify-between">
                    <div className="text-xs font-bold text-ink flex items-center gap-1.5">
                      <Hash size={14} className="text-i9" /> Numeração ativa
                    </div>
                    <button type="button" onClick={recarregarProximos} disabled={carregandoProximo}
                            className="text-[11px] text-muted hover:text-ink flex items-center gap-1 disabled:opacity-40">
                      <RefreshCw size={11} className={carregandoProximo ? 'animate-spin' : ''} /> Atualizar
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-3 text-sm">
                    <div className="bg-bg rounded px-3 py-2">
                      <div className="text-[10px] text-muted uppercase font-bold">Próxima NF-e</div>
                      <div className="font-mono font-extrabold text-lg">
                        {proximoNfe ? `nº ${proximoNfe.numero} · s${proximoNfe.serie}` : '—'}
                      </div>
                      {proximoNfe?.fonte === 'forcado' && (
                        <div className="text-[10px] text-i9 font-semibold">forçado no cadastro</div>
                      )}
                    </div>
                    <div className="bg-bg rounded px-3 py-2">
                      <div className="text-[10px] text-muted uppercase font-bold">Próxima NFC-e</div>
                      <div className="font-mono font-extrabold text-lg">
                        {proximoNfce ? `nº ${proximoNfce.numero} · s${proximoNfce.serie}` : '—'}
                      </div>
                      {proximoNfce?.fonte === 'forcado' && (
                        <div className="text-[10px] text-i9 font-semibold">forçado no cadastro</div>
                      )}
                    </div>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div className="flex flex-col gap-1.5">
                  <label className="text-xs font-bold text-muted uppercase">Forçar próximo nº NF-e</label>
                  <input
                    name="proximo_nnf_inicial_nfe"
                    type="number"
                    min={1}
                    value={formData.proximo_nnf_inicial_nfe ?? ''}
                    onChange={handleChange}
                    placeholder="Vazio = MAX+1 normal"
                    className="bg-field border border-line rounded-lg px-3 py-2 text-sm focus:border-i9 outline-none"
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <label className="text-xs font-bold text-muted uppercase">Forçar próximo nº NFC-e</label>
                  <input
                    name="proximo_nnf_inicial_nfce"
                    type="number"
                    min={1}
                    value={formData.proximo_nnf_inicial_nfce ?? ''}
                    onChange={handleChange}
                    placeholder="Vazio = MAX+1 normal"
                    className="bg-field border border-line rounded-lg px-3 py-2 text-sm focus:border-i9 outline-none"
                  />
                </div>
              </div>
              <div className="text-[11px] text-muted -mt-2">
                Se preencher, o sistema usa esse número <b>uma vez</b> (na próxima emissão) e
                depois volta ao sequencial MAX+1. Útil pra migração de ERP ou correção pontual.
              </div>
            </div>

            <div className="flex flex-col gap-4">
              <div className="bg-line-soft p-4 rounded-lg flex flex-col gap-4">
                <div className="text-sm font-bold text-ink flex items-center gap-2">
                  <UploadCloud size={18} className="text-i9" /> Certificado A1 (.pfx)
                </div>

                {isEditing && certAtivo && (
                  <div className="mb-2 p-3 bg-white border border-line rounded-lg text-xs flex flex-col gap-1">
                    <div className="flex justify-between items-center">
                      <span className="font-bold text-emerald-600">Certificado Ativo</span>
                      {certMetaExibido?.vencimento &&
                        <span className="text-muted">Vence em: {parseUTC(certMetaExibido.vencimento).toLocaleDateString('pt-BR')}</span>
                      }
                    </div>
                    {certMetaExibido?.emissor && (
                      <span className="text-muted truncate" title={certMetaExibido.emissor}>
                        Emissor: {certMetaExibido.emissor}
                      </span>
                    )}
                    {certMetaExibido?.sujeito && (
                      <span className="text-muted truncate" title={certMetaExibido.sujeito}>
                        Titular: {certMetaExibido.sujeito}
                      </span>
                    )}
                  </div>
                )}

                <div className="flex flex-col gap-1.5">
                  <label className="text-xs font-bold text-muted uppercase">
                    {certAtivo ? 'Substituir Arquivo (.pfx)' : 'Arquivo (.pfx ou .p12)'}
                  </label>
                  <input type="file" accept=".pfx,.p12" onChange={handleFileChange} className="text-sm file:mr-4 file:py-2 file:px-4 file:rounded-lg file:border-0 file:text-sm file:font-semibold file:bg-i9-tint file:text-i9 hover:file:bg-i9 hover:file:text-white transition-colors cursor-pointer" />
                </div>

                <div className="flex flex-col gap-1.5">
                  <label className="text-xs font-bold text-muted uppercase">Senha do Certificado</label>
                  <input type="password" value={certSenha} onChange={(e) => setCertSenha(e.target.value)} className="bg-field border border-line rounded-lg px-3 py-2 text-sm focus:border-i9 outline-none" placeholder={certFile ? 'Senha obrigatória para upload' : 'Senha'} required={!!certFile} />
                  <span className="text-[10px] text-muted leading-tight mt-1">A senha é armazenada de forma segura com criptografia de ponta a ponta.</span>
                </div>
              </div>

              {/* Token de Integração (API Key) — admin only */}
              {meIsAdmin && (
                <div className="bg-i9-tint border border-i9/30 p-4 rounded-lg flex flex-col gap-2">
                  <div className="text-sm font-bold text-ink flex items-center gap-2">
                    Seu Token de Integração (API Key)
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-400 text-black font-extrabold tracking-wide">NOVO</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      readOnly
                      value={tokenIntegracao || (isEditing ? '—' : 'Será gerado ao salvar a empresa')}
                      className="flex-1 bg-white border border-line rounded-lg px-3 py-2 text-sm font-mono truncate focus:border-i9 outline-none"
                    />
                    <button
                      type="button"
                      onClick={copiarToken}
                      disabled={!tokenIntegracao}
                      className="bg-white border border-i9/40 text-i9 font-bold text-sm px-3 py-2 rounded-lg hover:bg-i9 hover:text-white transition-colors disabled:opacity-40 flex items-center gap-1.5"
                    >
                      {copiado ? <Check size={14} /> : <Copy size={14} />}
                      {copiado ? 'Copiado' : 'Copiar'}
                    </button>
                  </div>
                  <span className="text-[11px] text-muted">
                    Chave usada pelo InnoSystem (header <code className="font-mono">X-API-Key</code>) para autenticar as chamadas de <code className="font-mono">/integracao</code> em nome deste cliente. Nunca exposta ao navegador do cliente final.
                  </span>
                </div>
              )}
            </div>

          </div>
        </div>

        {/* Bloco: Inutilização (só edit) */}
        {isEditing && (
          <div className="bg-card border border-line rounded-DEFAULT shadow p-6">
            <h2 className="text-sm font-bold text-i9 uppercase tracking-wider mb-4 border-b border-line pb-2">
              Inutilizar Faixa de Numeração
            </h2>
            <div className="text-xs text-muted mb-4 leading-relaxed">
              Declara à SEFAZ que uma faixa de números <strong>não foi usada</strong> e
              não será usada. Útil pra fechar buracos na sequência sem trocar de série.
              A SEFAZ limita 999 números por lote — faixas maiores são quebradas
              automaticamente em vários envios.
            </div>
            <div className="grid grid-cols-1 md:grid-cols-4 gap-3 mb-3">
              <div className="flex flex-col gap-1.5">
                <label className="text-xs font-bold text-muted uppercase">Modelo</label>
                <select
                  value={inutModelo}
                  onChange={(e) => setInutModelo(e.target.value as '55' | '65')}
                  className="bg-field border border-line rounded-lg px-3 py-2 text-sm focus:border-i9 outline-none"
                >
                  <option value="55">NF-e (55)</option>
                  <option value="65">NFC-e (65)</option>
                </select>
              </div>
              <div className="flex flex-col gap-1.5">
                <label className="text-xs font-bold text-muted uppercase">Número Inicial</label>
                <input
                  type="number"
                  min={1}
                  value={inutIni}
                  onChange={(e) => setInutIni(e.target.value)}
                  className="bg-field border border-line rounded-lg px-3 py-2 text-sm focus:border-i9 outline-none"
                  placeholder="Ex: 60"
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <label className="text-xs font-bold text-muted uppercase">Número Final</label>
                <input
                  type="number"
                  min={1}
                  value={inutFin}
                  onChange={(e) => setInutFin(e.target.value)}
                  className="bg-field border border-line rounded-lg px-3 py-2 text-sm focus:border-i9 outline-none"
                  placeholder="Ex: 70000"
                />
              </div>
              <div className="flex flex-col gap-1.5 justify-end">
                <button
                  type="button"
                  onClick={handleInutilizar}
                  disabled={inutLoading}
                  className="flex items-center justify-center gap-2 px-4 py-2 rounded-lg text-sm font-bold text-white bg-gradient-to-b from-i9 to-i9-dark shadow-sm hover:opacity-90 disabled:opacity-50 transition-opacity"
                >
                  {inutLoading ? <Loader2 size={14} className="animate-spin" /> : null}
                  {inutLoading ? 'Enviando...' : 'Inutilizar Faixa'}
                </button>
              </div>
            </div>
            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-bold text-muted uppercase">Justificativa (mín. 15 caracteres)</label>
              <input
                value={inutJust}
                onChange={(e) => setInutJust(e.target.value)}
                className="bg-field border border-line rounded-lg px-3 py-2 text-sm focus:border-i9 outline-none"
                placeholder="Ex: Correção de sequência por gap na numeração do sistema emissor"
              />
            </div>
            {inutStatus && (
              <div className="mt-3 text-xs px-3 py-2 rounded bg-line-soft text-ink-soft">
                {inutStatus}
              </div>
            )}
          </div>
        )}

        <div className="flex justify-end gap-3">
          <Link to={voltarPara} className="px-5 py-2.5 rounded-lg text-sm font-bold text-ink-soft bg-field border border-line hover:bg-line-soft transition-colors">
            Cancelar
          </Link>
          <button type="submit" disabled={salvando} className="flex items-center gap-2 px-5 py-2.5 rounded-lg text-sm font-bold text-white bg-gradient-to-b from-i9 to-i9-dark shadow-sm hover:opacity-90 disabled:opacity-50 transition-opacity">
            <Save size={16} />
            {salvando ? 'Salvando...' : 'Salvar Empresa'}
          </button>
        </div>
      </form>
    </div>
  );
}
