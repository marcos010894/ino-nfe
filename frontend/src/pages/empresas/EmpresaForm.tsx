import { useState, useEffect, useMemo, useRef } from 'react';
import { useNavigate, useParams, Link } from 'react-router-dom';
import {
  ArrowLeft, Save, UploadCloud, Loader2, Zap, RefreshCw, Hash,
  Eye, EyeOff, Copy, Check, ChevronRight, Image as ImageIcon,
  CheckCircle2, AlertCircle,
} from 'lucide-react';

import api from '../../lib/api';
import { formatCNPJ, formatCEP, unformat, unformatCNPJ } from '../../lib/formatters';
import { validarCNPJ } from '../../lib/validators';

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
    className="inline-flex items-center gap-2 select-none"
    aria-pressed={liberada}
  >
    <span className={`inline-block w-9 h-5 rounded-full transition-colors ${liberada ? 'bg-emerald-500' : 'bg-neutral-400'} relative`}>
      <span className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white transition-transform ${liberada ? 'translate-x-4' : ''}`} />
    </span>
    <span className={`text-sm font-bold ${liberada ? 'text-emerald-600' : 'text-red-500'}`}>
      {liberada ? 'Liberada' : 'Bloqueada'}
    </span>
  </button>
);

// Switch liga/desliga por modelo (NT 10 mockup Cadastro v2).
const SwitchModelo = ({ ligado, onChange, label = 'modelo' }: { ligado: boolean; onChange: (v: boolean) => void; label?: string }) => (
  <button
    type="button"
    role="switch"
    aria-checked={ligado}
    onClick={() => onChange(!ligado)}
    className="inline-flex items-center gap-2 select-none"
    title={ligado ? `${label} ligado` : `${label} desligado`}
  >
    <span className={`inline-block w-10 h-5 rounded-full transition-colors ${ligado ? 'bg-emerald-500' : 'bg-neutral-300'} relative`}>
      <span className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white transition-transform ${ligado ? 'translate-x-5' : ''}`} />
    </span>
    <span className={`text-xs font-bold ${ligado ? 'text-emerald-600' : 'text-neutral-500'}`}>
      {ligado ? 'Ligada' : 'Desligada'}
    </span>
  </button>
);

type SecaoId = 1 | 2 | 3 | 4;

// Gera senha aleatória segura (16 chars alfanuméricos + símbolos amigáveis).
function gerarSenhaAleatoria(len = 16): string {
  const alfabeto = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789!@#$%&*';
  const buf = new Uint32Array(len);
  (window.crypto || (window as any).msCrypto).getRandomValues(buf);
  return Array.from(buf, (n) => alfabeto[n % alfabeto.length]).join('');
}

export default function EmpresaForm() {
  const { id } = useParams();
  const navigate = useNavigate();
  const isEditing = Boolean(id);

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
    codigo_municipio: '',
    contato_telefone: '',
    contato_email: '',
    regime_tributario: 'Simples Nacional',
    csc_id: '',
    csc_token: '',
    serie_nfe: 1,
    serie_nfce: 1,
    proximo_nnf_inicial_nfe: '' as string | number | null,
    proximo_nnf_inicial_nfce: '' as string | number | null,
    codigo_cliente_innosystem: '',
    bloqueada: false,
    // NT 10 mockup — liga/desliga por modelo. Default true pra retrocompat.
    emite_nfe: true,
    emite_nfce: true,
  });

  // Acesso do dono (admin only)
  const [donoEmail, setDonoEmail] = useState('');
  const [donoNome, setDonoNome] = useState('');
  const [donoSenha, setDonoSenha] = useState('');
  const [donoConfirma, setDonoConfirma] = useState('');
  const [mostrarSenha, setMostrarSenha] = useState(false);
  // Senha revelada do backend (admin reveal — NT 3 mockup Cadastro v2).
  const [senhaRevelada, setSenhaRevelada] = useState<string | null>(null);
  const [dataInicio, setDataInicio] = useState<string>('');
  const [tokenIntegracao, setTokenIntegracao] = useState<string>('');
  const [copiado, setCopiado] = useState(false);

  // Certificado
  const [certFile, setCertFile] = useState<File | null>(null);
  const [certSenha, setCertSenha] = useState('');
  const [certMetaExibido, setCertMetaExibido] = useState<{
    vencimento?: string; emissor?: string; sujeito?: string;
  } | null>(null);
  const [certAtivo, setCertAtivo] = useState(false);

  // Logomarca (NT 8 mockup)
  const [hasLogo, setHasLogo] = useState(false);
  const [logoVersao, setLogoVersao] = useState(0);
  const [logoUploading, setLogoUploading] = useState(false);
  const [logoAviso, setLogoAviso] = useState<string>('');
  const logoInputRef = useRef<HTMLInputElement | null>(null);

  const [loading, setLoading] = useState(isEditing);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');

  // Preview do próximo nNF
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
      // silencioso
    } finally {
      setCarregandoProximo(false);
    }
  }

  useEffect(() => { recarregarProximos(); }, [isEditing, id]);

  // Acordeão — NT 7 mockup. Novo: abre seção 1. Edição: todas fechadas.
  const [secoesAbertas, setSecoesAbertas] = useState<Set<SecaoId>>(
    isEditing ? new Set() : new Set([1]),
  );
  const toggleSecao = (n: SecaoId) =>
    setSecoesAbertas((prev) => {
      const next = new Set(prev);
      if (next.has(n)) next.delete(n);
      else next.add(n);
      return next;
    });
  const continuarPara = (n: SecaoId) => {
    const prox = (n + 1) as SecaoId;
    setSecoesAbertas(new Set(prox <= 4 ? [prox] : [n]));
    document.getElementById(`sec${prox}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  // Carrega dados existentes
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
            csc_token: '',
            serie_nfe: emp.serie_nfe ?? 1,
            serie_nfce: emp.serie_nfce ?? 1,
            proximo_nnf_inicial_nfe: emp.proximo_nnf_inicial_nfe ?? '',
            proximo_nnf_inicial_nfce: emp.proximo_nnf_inicial_nfce ?? '',
            codigo_cliente_innosystem: emp.codigo_cliente_innosystem || '',
            bloqueada: !!emp.bloqueada,
            emite_nfe: emp.emite_nfe ?? true,
            emite_nfce: emp.emite_nfce ?? true,
          }));
          setDonoEmail(emp.dono?.email || '');
          setDonoNome(emp.dono?.nome || '');
          setTokenIntegracao(emp.dono?.token_integracao || '');
          setSenhaRevelada(emp.dono?.senha_revelada || null);
          setDataInicio(isoToDateInput(emp.criado_em));
          setCertAtivo(!!emp.tem_certificado);
          setCertMetaExibido({
            vencimento: emp.certificado_vencimento || undefined,
            emissor: emp.certificado_emissor || undefined,
            sujeito: emp.certificado_sujeito || undefined,
          });
          setHasLogo(!!emp.has_logo);
          setLogoVersao(emp.logo_versao || 0);
          // Reflete status atual do ACBr no chip + banner (bug: antes abria sempre amber).
          setAcbrStatusMsg(emp.acbr_ultimo_status || (emp.acbr_sincronizado ? 'Sincronizado' : ''));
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
            emite_nfe: emp.emite_nfe ?? true,
            emite_nfce: emp.emite_nfce ?? true,
          }));
          setCertAtivo(!!emp.has_certificado);
          setAcbrStatusMsg(emp.acbr_ultimo_status || (emp.acbr_sincronizado ? 'Sincronizado' : ''));
          setCertMetaExibido({
            vencimento: emp.certificado_vencimento || undefined,
            emissor: emp.certificado_emissor || undefined,
            sujeito: emp.certificado_sujeito || undefined,
          });
          setHasLogo(!!emp.has_logo);
          setLogoVersao(emp.logo_versao || 0);
        }
      } catch (err: any) {
        setErro(err?.response?.data?.detail || 'Erro ao carregar empresa.');
      } finally {
        setLoading(false);
      }
    };
    carregar();
  }, [id, meIsAdmin]); // eslint-disable-line react-hooks/exhaustive-deps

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
    // 18 chars = CNPJ formatado completo (AA.AAA.AAA/AAAA-DD). Dispara autofill.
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
    const limpo = unformatCNPJ(cnpjFormatado);
    if (limpo.length !== 14) return;
    setBuscandoCnpj(true);
    try {
      // BrasilAPI pode retornar 404 pra CNPJ alfa (NT 2026.004). Silencioso.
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

  // Logomarca — upload imediato, versão incrementada no backend serve de cache-buster.
  const handleLogoChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!id) {
      setLogoAviso('Salve a empresa primeiro para enviar a logomarca.');
      return;
    }
    // Aviso de dimensão (não bloqueia — cliente decide):
    const url = URL.createObjectURL(file);
    const probe = new window.Image();
    probe.onload = () => {
      if (probe.width < 600) setLogoAviso(`Imagem tem ${probe.width}×${probe.height}px. Recomendado: ao menos 600 px de largura pra não serrilhar.`);
      else if (probe.height > probe.width) setLogoAviso('Imagem vertical. Logomarca horizontal fica melhor na nota e no cupom.');
      else setLogoAviso('');
      URL.revokeObjectURL(url);
    };
    probe.src = url;

    setLogoUploading(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await api.post(`/empresas/${id}/logo`, fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      setHasLogo(!!res.data?.has_logo);
      setLogoVersao(res.data?.logo_versao || 0);
    } catch (err: any) {
      setLogoAviso(err?.response?.data?.detail || 'Erro ao enviar logomarca.');
    } finally {
      setLogoUploading(false);
      // libera o input pra permitir re-upload do mesmo nome
      if (logoInputRef.current) logoInputRef.current.value = '';
    }
  };

  const handleLogoRemove = async () => {
    if (!id) return;
    setLogoUploading(true);
    try {
      await api.delete(`/empresas/${id}/logo`);
      setHasLogo(false);
      setLogoVersao(0);
      setLogoAviso('');
    } catch (err: any) {
      setLogoAviso(err?.response?.data?.detail || 'Erro ao remover logomarca.');
    } finally {
      setLogoUploading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErro('');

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

      const dataToSave: any = {
        razao_social: formData.razao_social,
        nome_fantasia: formData.nome_fantasia,
        // CNPJ alfanumérico (NT 2026.004) — manter letras.
        cnpj: unformatCNPJ(formData.cnpj),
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
        serie_nfe: Number(formData.serie_nfe) || 1,
        serie_nfce: Number(formData.serie_nfce) || 1,
        proximo_nnf_inicial_nfe: formData.proximo_nnf_inicial_nfe ? Number(formData.proximo_nnf_inicial_nfe) : null,
        proximo_nnf_inicial_nfce: formData.proximo_nnf_inicial_nfce ? Number(formData.proximo_nnf_inicial_nfce) : null,
        emite_nfe: !!formData.emite_nfe,
        emite_nfce: !!formData.emite_nfce,
      };
      if (formData.csc_token) dataToSave.csc_token = formData.csc_token;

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

      const rotaBase = meIsAdmin ? '/admin/empresas' : '/empresas/';
      if (isEditing) {
        const url = meIsAdmin ? `${rotaBase}/${id}` : `${rotaBase}${id}`;
        await api.put(url, dataToSave);
      } else {
        const res = await api.post(rotaBase, dataToSave);
        empresaId = res.data.id;
        if (meIsAdmin && res.data?.dono?.token_integracao) {
          setTokenIntegracao(res.data.dono.token_integracao);
        }
      }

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

  const handleSincronizarAcbr = async () => {
    if (!id) return;
    setSincronizandoAcbr(true);
    setAcbrStatusMsg('');
    try {
      const res = await api.post(`/empresas/${id}/sincronizar-acbr`);
      setAcbrStatusMsg(res.data.acbr_ultimo_status || 'Emissão fiscal ativada com sucesso!');
    } catch (err: any) {
      const detail = err?.response?.data?.detail;
      setAcbrStatusMsg(
        typeof detail === 'string'
          ? detail
          : detail
            ? JSON.stringify(detail)
            : 'Erro ao comunicar com a ACBr API.',
      );
    } finally {
      setSincronizandoAcbr(false);
    }
  };

  // Resumo + pendências por seção (NT 7 mockup Cadastro v2).
  const resumoSecoes = useMemo(() => {
    const s1Pend: string[] = [];
    if (!formData.razao_social) s1Pend.push('Razão social');
    if (!formData.nome_fantasia) s1Pend.push('Nome fantasia');
    if (!formData.cnpj) s1Pend.push('CNPJ');
    else if (!validarCNPJ(formData.cnpj)) s1Pend.push('CNPJ inválido');
    if (!formData.codigo_municipio) s1Pend.push('Cód. município IBGE');
    const s1Resumo = formData.cnpj
      ? `${formData.cnpj}${formData.uf ? ` · UF ${formData.uf}` : ''}`
      : 'Dados cadastrais e logomarca.';

    const s2Pend: string[] = [];
    if (!formData.emite_nfe && !formData.emite_nfce) s2Pend.push('Ligue a NF-e, a NFC-e ou as duas');
    if (formData.emite_nfce) {
      if (!formData.csc_id) s2Pend.push('CSC ID (NFC-e)');
      if (!certAtivo && !formData.csc_token) s2Pend.push('CSC Token (NFC-e)');
    }
    if (formData.emite_nfe && !certAtivo && !certFile) s2Pend.push('Certificado digital (NF-e)');
    const modos: string[] = [];
    if (formData.emite_nfe) modos.push('NF-e');
    if (formData.emite_nfce) modos.push('NFC-e');
    const s2Resumo = modos.length
      ? `Emite ${modos.join(' + ')}${certAtivo ? ' · certificado ativo' : ''}`
      : 'Nenhum modelo ligado.';

    const s3Pend: string[] = [];
    if (meIsAdmin) {
      if (!donoEmail) s3Pend.push('E-mail do cliente');
      if (!isEditing && (!donoSenha || donoSenha.length < 6)) s3Pend.push('Senha (mín. 6)');
      if (donoSenha && donoSenha !== donoConfirma) s3Pend.push('Confirmação de senha');
    }
    const s3Resumo = meIsAdmin
      ? donoEmail || 'Cadastre o acesso do cliente.'
      : 'Dados do dono — gerenciado pelo master.';

    const s4Pend: string[] = [];
    if (!formData.emite_nfe && !formData.emite_nfce) s4Pend.push('Nenhum modelo ligado');
    const s4Resumo = acbrStatusMsg || 'Após salvar, ative a emissão fiscal.';

    return {
      1: { resumo: s1Resumo, pend: s1Pend, opcional: false },
      2: { resumo: s2Resumo, pend: s2Pend, opcional: false },
      3: { resumo: s3Resumo, pend: s3Pend, opcional: !meIsAdmin },
      4: { resumo: s4Resumo, pend: s4Pend, opcional: !isEditing },
    } as const;
  }, [
    formData.razao_social, formData.nome_fantasia, formData.cnpj, formData.uf,
    formData.codigo_municipio, formData.emite_nfe, formData.emite_nfce,
    formData.csc_id, formData.csc_token, certAtivo, certFile,
    meIsAdmin, donoEmail, donoSenha, donoConfirma, isEditing, acbrStatusMsg,
  ]);

  if (loading || meIsAdmin === null) {
    return <div className="p-8 text-center text-muted font-bold">Carregando...</div>;
  }

  const tituloTopo = isEditing
    ? `${formData.nome_fantasia || formData.razao_social || 'Empresa'} · #${id}`
    : 'Nova Empresa';
  const voltarPara = meIsAdmin ? '/admin/empresas' : '/empresas';

  const emissaoAtiva = /ativo|sincroniz|config ok/i.test(acbrStatusMsg || '');

  return (
    <div>
      <div className="flex items-center gap-4 mb-6">
        <Link to={voltarPara} className="text-muted hover:text-ink transition-colors">
          <ArrowLeft size={20} />
        </Link>
        <div className="flex-1 flex items-center justify-between flex-wrap gap-3">
          <h1 className="text-2xl font-extrabold tracking-tight uppercase">{tituloTopo}</h1>
          <div className="flex items-center gap-2">
            <span
              className={`text-xs font-bold px-3 py-1.5 rounded-full border ${
                emissaoAtiva
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                  : 'bg-amber-50 text-amber-700 border-amber-200'
              }`}
            >
              {emissaoAtiva ? '● Emissão ativa' : '● Emissão não ativada'}
            </span>
            {isEditing && (
              <Link
                to={`/empresas/${id}/regras`}
                className="bg-line-soft border border-line text-ink font-bold px-4 py-2 rounded-lg text-sm hover:bg-i9-tint hover:border-i9 hover:text-i9 transition-colors"
              >
                Regras Fiscais
              </Link>
            )}
            {isEditing && (
              <Link
                to={`/empresas/${id}/ferramentas`}
                className="bg-line-soft border border-line text-ink font-bold px-4 py-2 rounded-lg text-sm hover:bg-i9-tint hover:border-i9 hover:text-i9 transition-colors"
              >
                Ferramentas
              </Link>
            )}
          </div>
        </div>
      </div>

      <form onSubmit={handleSubmit} className="flex flex-col gap-5">
        {erro && (
          <div className="bg-warn-tint text-warn p-3 rounded-lg text-sm font-semibold border border-[#f0c9c4]">
            {erro}
          </div>
        )}

        {acbrStatusMsg && (() => {
          const isErro = /erro|rejeit|falh/i.test(acbrStatusMsg);
          const cls = isErro
            ? 'bg-red-500/10 text-red-500 border-red-500/30'
            : 'bg-emerald-50 text-emerald-700 border-emerald-200';
          return (
            <div className={`${cls} border p-3 rounded-lg text-sm font-semibold flex items-start gap-2`}>
              <Zap size={16} className="mt-0.5 flex-shrink-0" />
              <span>{acbrStatusMsg}</span>
            </div>
          );
        })()}

        {/* ============ SEÇÃO 1 — EMPRESA (dados + endereço + logomarca) ============ */}
        <Acordeao
          id="sec1"
          numero={1}
          titulo="Empresa"
          resumo={resumoSecoes[1].resumo}
          pend={resumoSecoes[1].pend}
          opcional={resumoSecoes[1].opcional}
          aberta={secoesAbertas.has(1)}
          onToggle={() => toggleSecao(1)}
        >
          <Subtitulo>Dados da empresa</Subtitulo>
          <div className="flex flex-col gap-1.5 max-w-md">
            <label className="text-xs font-bold text-muted uppercase">CNPJ *</label>
            <div className="relative">
              <input
                name="cnpj"
                value={formData.cnpj}
                onChange={handleCnpjChange}
                required
                className="w-full bg-field border border-line rounded-lg px-3 py-2 text-sm font-mono focus:border-i9 focus:ring-1 focus:ring-i9 outline-none"
                placeholder="00.000.000/0000-00"
                maxLength={18}
                autoComplete="off"
              />
              {buscandoCnpj && <Loader2 size={16} className="absolute right-3 top-2.5 text-muted animate-spin" />}
            </div>
            <p className="text-[11px] text-muted">
              Aceita também o CNPJ novo com letras (NT 2026.004). Teste: <code className="font-mono">12.ABC.345/01DE-35</code>.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-4">
            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-bold text-muted uppercase">Razão social *</label>
              <input name="razao_social" value={formData.razao_social} onChange={handleChange} required className="bg-field border border-line rounded-lg px-3 py-2 text-sm focus:border-i9 focus:ring-1 focus:ring-i9 outline-none" />
            </div>
            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-bold text-muted uppercase">Nome fantasia *</label>
              <input name="nome_fantasia" value={formData.nome_fantasia} onChange={handleChange} required className="bg-field border border-line rounded-lg px-3 py-2 text-sm focus:border-i9 focus:ring-1 focus:ring-i9 outline-none" />
            </div>
            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-bold text-muted uppercase">Inscrição estadual</label>
              <input
                name="inscricao_estadual"
                value={formData.inscricao_estadual}
                onChange={(e) => {
                  // IE auto-cleaned: só dígitos no state.
                  const limpo = e.target.value.replace(/\D/g, '');
                  setFormData(prev => ({ ...prev, inscricao_estadual: limpo }));
                }}
                className="bg-field border border-line rounded-lg px-3 py-2 text-sm font-mono focus:border-i9 focus:ring-1 focus:ring-i9 outline-none"
                placeholder="Só dígitos"
                autoComplete="off"
              />
            </div>
          </div>

          <Subtitulo>Endereço</Subtitulo>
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
              <input name="uf" value={formData.uf} onChange={handleChange} maxLength={2} className="bg-field border border-line rounded-lg px-3 py-2 text-sm uppercase focus:border-i9 outline-none" />
            </div>
          </div>

          <Subtitulo>
            Logomarca <span className="ml-1 text-[10px] font-normal lowercase text-muted">opcional</span>
          </Subtitulo>
          {!id && (
            <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg p-2.5">
              Salve a empresa primeiro para enviar a logomarca.
            </p>
          )}
          <div className="grid grid-cols-1 md:grid-cols-[minmax(220px,300px),1fr] gap-5 items-start">
            <div className="flex flex-col gap-2">
              <label
                htmlFor="logoFile"
                className={`grid place-items-center gap-1 text-center border-2 border-dashed rounded-xl px-4 py-6 cursor-pointer ${id ? 'border-i9/60 hover:bg-i9-tint' : 'border-neutral-300 opacity-60 cursor-not-allowed'}`}
              >
                <UploadCloud size={28} className="text-i9" />
                <b className="text-i9 text-sm">Escolher logomarca</b>
                <small className="text-xs text-muted">PNG ou JPG, até 5 MB</small>
              </label>
              <input
                id="logoFile"
                ref={logoInputRef}
                type="file"
                accept="image/png,image/jpeg"
                hidden
                onChange={handleLogoChange}
                disabled={!id || logoUploading}
              />
              <div className="bg-i9-tint rounded-lg p-3 text-xs text-ink-soft">
                <b className="block mb-1">Para a logomarca sair bonita:</b>
                <ul className="list-disc pl-5 flex flex-col gap-0.5">
                  <li>Formato <b>PNG ou JPG</b>, até 5 MB.</li>
                  <li><b>Horizontal</b> (mais larga que alta) fica melhor.</li>
                  <li>Pelo menos <b>600 px de largura</b>.</li>
                  <li>Fundo <b>branco ou transparente</b>, sem bordas sobrando.</li>
                  <li>Cores fortes: no cupom ela sai em <b>preto e branco</b>.</li>
                </ul>
              </div>
            </div>
            <div className="flex flex-col gap-2">
              <div className="text-xs font-bold text-muted uppercase">Logomarca enviada</div>
              <div className="min-h-[170px] rounded-xl border border-line bg-neutral-50 grid place-items-center p-3">
                {logoUploading ? (
                  <div className="flex items-center gap-2 text-muted text-sm">
                    <Loader2 size={16} className="animate-spin" /> Processando…
                  </div>
                ) : hasLogo && id ? (
                  <img
                    src={`${api.defaults.baseURL}/empresas/${id}/logo?variant=original&v=${logoVersao}`}
                    alt="Logomarca"
                    className="max-w-full max-h-[150px] object-contain"
                  />
                ) : (
                  <div className="text-sm text-muted flex items-center gap-2">
                    <ImageIcon size={16} /> Nenhuma logomarca enviada
                  </div>
                )}
              </div>
              {logoAviso && (
                <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg p-2">
                  {logoAviso}
                </p>
              )}
              {hasLogo && id && (
                <div className="flex gap-2">
                  <label htmlFor="logoFile" className="text-xs bg-i9-tint text-i9 border border-i9/30 font-bold px-3 py-1.5 rounded-lg cursor-pointer hover:bg-i9 hover:text-white transition-colors">
                    Trocar logomarca
                  </label>
                  <button
                    type="button"
                    onClick={handleLogoRemove}
                    disabled={logoUploading}
                    className="text-xs bg-white text-red-500 border border-red-500/30 font-bold px-3 py-1.5 rounded-lg hover:bg-red-500/10 transition-colors"
                  >
                    Remover
                  </button>
                </div>
              )}
            </div>
          </div>

          <Continuar onClick={() => continuarPara(1)} />
        </Acordeao>

        {/* ============ SEÇÃO 2 — FISCAL E CERTIFICADO ============ */}
        <Acordeao
          id="sec2"
          numero={2}
          titulo="Fiscal e certificado"
          resumo={resumoSecoes[2].resumo}
          pend={resumoSecoes[2].pend}
          opcional={resumoSecoes[2].opcional}
          aberta={secoesAbertas.has(2)}
          onToggle={() => toggleSecao(2)}
        >
          <div className="flex flex-col gap-1.5 max-w-xs">
            <label className="text-xs font-bold text-muted uppercase">Regime tributário</label>
            <select name="regime_tributario" value={formData.regime_tributario} onChange={handleChange} className="bg-field border border-line rounded-lg px-3 py-2 text-sm focus:border-i9 outline-none">
              <option value="MEI">MEI</option>
              <option value="Simples Nacional">Simples Nacional</option>
              <option value="Lucro Presumido">Lucro Presumido</option>
              <option value="Lucro Real">Lucro Real</option>
            </select>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <ModeloBloco
              titulo="NF-e"
              subtitulo="modelo 55 · nota em A4"
              ligado={formData.emite_nfe}
              onToggleLigado={(v) => setFormData(prev => ({ ...prev, emite_nfe: v }))}
            >
              <div className="grid grid-cols-2 gap-3">
                <div className="flex flex-col gap-1.5">
                  <label className="text-xs font-bold text-muted uppercase">Série</label>
                  <input
                    name="serie_nfe"
                    type="number"
                    min={1}
                    max={999}
                    value={formData.serie_nfe}
                    onChange={handleChange}
                    className="bg-field border border-line rounded-lg px-3 py-2 text-sm font-mono focus:border-i9 outline-none"
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <label className="text-xs font-bold text-muted uppercase">Forçar próximo nº</label>
                  <input
                    name="proximo_nnf_inicial_nfe"
                    type="number"
                    min={1}
                    value={formData.proximo_nnf_inicial_nfe ?? ''}
                    onChange={handleChange}
                    placeholder="Vazio = MAX+1"
                    className="bg-field border border-line rounded-lg px-3 py-2 text-sm font-mono focus:border-i9 outline-none"
                  />
                </div>
              </div>
            </ModeloBloco>

            <ModeloBloco
              titulo="NFC-e"
              subtitulo="modelo 65 · cupom"
              ligado={formData.emite_nfce}
              onToggleLigado={(v) => setFormData(prev => ({ ...prev, emite_nfce: v }))}
            >
              <div className="grid grid-cols-2 gap-3">
                <div className="flex flex-col gap-1.5">
                  <label className="text-xs font-bold text-muted uppercase">CSC ID</label>
                  <input
                    name="csc_id"
                    value={formData.csc_id}
                    onChange={handleChange}
                    className="bg-field border border-line rounded-lg px-3 py-2 text-sm font-mono focus:border-i9 outline-none"
                    placeholder="Ex.: 000001"
                    maxLength={6}
                    autoComplete="off"
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <label className="text-xs font-bold text-muted uppercase">CSC Token</label>
                  <input
                    name="csc_token"
                    type="password"
                    value={formData.csc_token}
                    onChange={handleChange}
                    className="bg-field border border-line rounded-lg px-3 py-2 text-sm font-mono focus:border-i9 outline-none"
                    placeholder={isEditing ? '(só se quiser trocar)' : 'Token da SEFAZ'}
                    maxLength={36}
                    autoComplete="off"
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <label className="text-xs font-bold text-muted uppercase">Série</label>
                  <input
                    name="serie_nfce"
                    type="number"
                    min={1}
                    max={999}
                    value={formData.serie_nfce}
                    onChange={handleChange}
                    className="bg-field border border-line rounded-lg px-3 py-2 text-sm font-mono focus:border-i9 outline-none"
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <label className="text-xs font-bold text-muted uppercase">Forçar próximo nº</label>
                  <input
                    name="proximo_nnf_inicial_nfce"
                    type="number"
                    min={1}
                    value={formData.proximo_nnf_inicial_nfce ?? ''}
                    onChange={handleChange}
                    placeholder="Vazio = MAX+1"
                    className="bg-field border border-line rounded-lg px-3 py-2 text-sm font-mono focus:border-i9 outline-none"
                  />
                </div>
              </div>
            </ModeloBloco>
          </div>

          {isEditing && (
            <div className="bg-white border border-line rounded-lg p-3 flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <div className="text-xs font-bold text-ink flex items-center gap-1.5">
                  <Hash size={14} className="text-i9" /> Numeração ativa
                </div>
                <button
                  type="button"
                  onClick={recarregarProximos}
                  disabled={carregandoProximo}
                  className="text-[11px] text-muted hover:text-ink flex items-center gap-1 disabled:opacity-40"
                >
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

          <Subtitulo>Certificado digital</Subtitulo>
          {isEditing && certAtivo && (
            <div className="p-3 bg-white border border-line rounded-lg text-xs flex flex-col gap-1">
              <div className="flex justify-between items-center">
                <span className="font-bold text-emerald-600">Certificado Ativo</span>
                {certMetaExibido?.vencimento &&
                  <span className="text-muted">Vence em: {parseUTC(certMetaExibido.vencimento).toLocaleDateString('pt-BR')}</span>
                }
              </div>
              {certMetaExibido?.emissor && (
                <span className="text-muted truncate" title={certMetaExibido.emissor}>Emissor: {certMetaExibido.emissor}</span>
              )}
              {certMetaExibido?.sujeito && (
                <span className="text-muted truncate" title={certMetaExibido.sujeito}>Titular: {certMetaExibido.sujeito}</span>
              )}
            </div>
          )}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-bold text-muted uppercase">
                {certAtivo ? 'Substituir arquivo (.pfx)' : 'Arquivo (.pfx ou .p12)'}
              </label>
              <input
                type="file"
                accept=".pfx,.p12"
                onChange={handleFileChange}
                className="text-sm file:mr-4 file:py-2 file:px-4 file:rounded-lg file:border-0 file:text-sm file:font-semibold file:bg-i9-tint file:text-i9 hover:file:bg-i9 hover:file:text-white transition-colors cursor-pointer"
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-bold text-muted uppercase">Senha do certificado</label>
              <input
                type="password"
                value={certSenha}
                onChange={(e) => setCertSenha(e.target.value)}
                autoComplete="new-password"
                className="bg-field border border-line rounded-lg px-3 py-2 text-sm focus:border-i9 outline-none"
                placeholder={certFile ? 'Senha obrigatória para upload' : 'Senha'}
                required={!!certFile}
              />
            </div>
          </div>

          <Continuar onClick={() => continuarPara(2)} />
        </Acordeao>

        {/* ============ SEÇÃO 3 — ACESSO E CONTROLE (admin only tem conteúdo relevante) ============ */}
        <Acordeao
          id="sec3"
          numero={3}
          titulo="Acesso e controle"
          resumo={resumoSecoes[3].resumo}
          pend={resumoSecoes[3].pend}
          opcional={resumoSecoes[3].opcional}
          aberta={secoesAbertas.has(3)}
          onToggle={() => toggleSecao(3)}
        >
          {meIsAdmin ? (
            <>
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
                    className="bg-field border border-line rounded-lg px-3 py-2 text-sm focus:border-i9 outline-none"
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <label className="text-xs font-bold text-muted uppercase">
                    Senha {isEditing ? '' : '*'}
                  </label>
                  <div className="relative">
                    <input
                      type={mostrarSenha ? 'text' : 'password'}
                      value={donoSenha || (mostrarSenha ? senhaRevelada || '' : '')}
                      onChange={(e) => setDonoSenha(e.target.value)}
                      autoComplete="new-password"
                      placeholder={isEditing ? 'Deixe em branco para manter' : 'Mínimo 6 caracteres'}
                      className="w-full bg-field border border-line rounded-lg px-3 py-2 pr-24 text-sm focus:border-i9 outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setMostrarSenha(v => !v)}
                      className="absolute right-16 top-1/2 -translate-y-1/2 text-muted hover:text-ink"
                      tabIndex={-1}
                      title={mostrarSenha ? 'Esconder senha' : 'Mostrar senha gravada'}
                    >
                      {mostrarSenha ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const nova = gerarSenhaAleatoria(16);
                        setDonoSenha(nova);
                        setDonoConfirma(nova);
                        setMostrarSenha(true);
                      }}
                      className="absolute right-1 top-1/2 -translate-y-1/2 text-i9 hover:bg-i9-tint rounded px-1.5 py-1 text-[10px] font-bold uppercase"
                      tabIndex={-1}
                      title="Gerar senha aleatória segura"
                    >
                      Gerar
                    </button>
                  </div>
                  <span className="text-[11px] text-muted">
                    {isEditing && senhaRevelada
                      ? 'O 👁 mostra a senha atual gravada.'
                      : 'A senha ficará gravada cifrada; o 👁 revela em edições futuras.'}
                  </span>
                </div>
                <div className="flex flex-col gap-1.5">
                  <label className="text-xs font-bold text-muted uppercase">
                    Confirmar senha {isEditing ? '' : '*'}
                  </label>
                  <input
                    type={mostrarSenha ? 'text' : 'password'}
                    value={donoConfirma}
                    onChange={(e) => setDonoConfirma(e.target.value)}
                    autoComplete="new-password"
                    placeholder={isEditing ? 'Deixe em branco para manter' : 'Repita a senha'}
                    className="bg-field border border-line rounded-lg px-3 py-2 text-sm focus:border-i9 outline-none"
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <label className="text-xs font-bold text-muted uppercase">Nome</label>
                  <input
                    value={donoNome}
                    onChange={(e) => setDonoNome(e.target.value)}
                    placeholder="Nome do dono (opcional)"
                    className="bg-field border border-line rounded-lg px-3 py-2 text-sm focus:border-i9 outline-none"
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <label className="text-xs font-bold text-muted uppercase">Data início *</label>
                  <input
                    type="date"
                    value={dataInicio}
                    onChange={(e) => setDataInicio(e.target.value)}
                    className="bg-field border border-line rounded-lg px-3 py-2 text-sm focus:border-i9 outline-none"
                    disabled={isEditing}
                  />
                  <span className="text-[11px] text-muted">
                    {isEditing ? `Cadastrada em ${fmtDataInputBR(dataInicio.replace(/-/g, '/'))}` : 'Hoje.'}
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
                </div>
                <div className="flex flex-col gap-1.5">
                  <label className="text-xs font-bold text-muted uppercase">Integrado ao Acesso</label>
                  <input
                    name="codigo_cliente_innosystem"
                    value={formData.codigo_cliente_innosystem}
                    onChange={handleChange}
                    placeholder="Ex.: 150"
                    className="bg-field border border-line rounded-lg px-3 py-2 text-sm focus:border-i9 outline-none"
                  />
                  <span className="text-[11px] text-muted">Código do cliente no InnoSystem.</span>
                </div>
              </div>
            </>
          ) : (
            <p className="text-sm text-muted">
              O acesso é gerenciado pelo master-admin. Fale com o suporte se precisar trocar e-mail ou senha.
            </p>
          )}

          <Continuar onClick={() => continuarPara(3)} />
        </Acordeao>

        {/* ============ SEÇÃO 4 — ATIVAÇÃO DA EMISSÃO FISCAL ============ */}
        <Acordeao
          id="sec4"
          numero={4}
          titulo="Ativação da emissão fiscal"
          resumo={resumoSecoes[4].resumo}
          pend={resumoSecoes[4].pend}
          opcional={resumoSecoes[4].opcional}
          aberta={secoesAbertas.has(4)}
          onToggle={() => toggleSecao(4)}
        >
          <ul className="grid grid-cols-1 md:grid-cols-3 gap-3 list-none m-0 p-0">
            <PassoCard
              numero={1}
              titulo="Preencher e salvar"
              feito={!!id}
              atual={!id}
              descricao={id ? 'Empresa salva' : 'Complete as seções 1 a 3 e salve.'}
            />
            <PassoCard
              numero={2}
              titulo="Ativar emissão fiscal"
              feito={emissaoAtiva}
              atual={!!id && !emissaoAtiva}
              descricao={emissaoAtiva ? 'Conectada à SEFAZ' : 'Dispara os PUTs de empresa/certificado/NF-e/NFC-e no ACBr.'}
            />
            <PassoCard
              numero={3}
              titulo="Token gerado"
              feito={!!tokenIntegracao}
              atual={!!id && !tokenIntegracao}
              descricao={tokenIntegracao ? 'API Key disponível abaixo.' : 'Gerado automaticamente ao ativar.'}
            />
          </ul>

          <div className="flex items-center gap-3 mt-3 flex-wrap">
            <button
              type="button"
              onClick={handleSincronizarAcbr}
              disabled={!id || sincronizandoAcbr}
              className="flex items-center gap-2 px-5 py-2.5 rounded-lg text-sm font-bold text-white bg-gradient-to-b from-i9 to-i9-dark shadow-sm hover:opacity-90 disabled:opacity-50 transition-opacity"
            >
              {sincronizandoAcbr ? <Loader2 size={16} className="animate-spin" /> : <Zap size={16} />}
              Ativar emissão fiscal
            </button>
            {!id && (
              <span className="text-xs text-muted">Salve a empresa primeiro.</span>
            )}
            {id && !formData.emite_nfe && !formData.emite_nfce && (
              <span className="text-xs font-bold text-amber-700">
                Volte à seção 2 e ligue NF-e ou NFC-e antes de ativar.
              </span>
            )}
          </div>

          {acbrStatusMsg && (
            <div
              className={`mt-3 px-4 py-3 rounded-lg border text-sm font-bold flex items-start gap-2 ${
                emissaoAtiva
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-red-50 border-red-200 text-red-800'
              }`}
            >
              {emissaoAtiva ? <CheckCircle2 size={16} className="mt-0.5 shrink-0" /> : <AlertCircle size={16} className="mt-0.5 shrink-0" />}
              <span className="whitespace-pre-wrap break-words">{acbrStatusMsg}</span>
            </div>
          )}

          {meIsAdmin && (
            <div className="bg-i9-tint border border-i9/30 p-4 rounded-lg flex flex-col gap-2 mt-4">
              <div className="text-sm font-bold text-ink">Token de integração (API Key)</div>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  readOnly
                  value={tokenIntegracao || (isEditing ? '—' : 'Será gerado quando a emissão for ativada')}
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
                Usado pelo InnoSystem (<code className="font-mono">X-API-Key</code>) nas chamadas de <code className="font-mono">/integracao</code>.
              </span>
            </div>
          )}
        </Acordeao>

        <div className="flex justify-end gap-3 sticky bottom-0 bg-bg/90 py-3 border-t border-line">
          <Link to={voltarPara} className="px-5 py-2.5 rounded-lg text-sm font-bold text-ink-soft bg-field border border-line hover:bg-line-soft transition-colors">
            Cancelar
          </Link>
          <button
            type="submit"
            disabled={salvando}
            className="flex items-center gap-2 px-5 py-2.5 rounded-lg text-sm font-bold text-white bg-gradient-to-b from-i9 to-i9-dark shadow-sm hover:opacity-90 disabled:opacity-50 transition-opacity"
          >
            <Save size={16} />
            {salvando ? 'Salvando...' : 'Salvar Empresa'}
          </button>
        </div>
      </form>
    </div>
  );
}

// ---------- subcomponentes ----------

function Acordeao({
  id, numero, titulo, resumo, pend, opcional, aberta, onToggle, children,
}: {
  id: string;
  numero: number;
  titulo: string;
  resumo: string;
  pend: string[];
  opcional: boolean;
  aberta: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  const completo = pend.length === 0 && !opcional;
  const chipCor = pend.length
    ? 'bg-amber-50 text-amber-700 border-amber-200'
    : opcional
      ? 'bg-neutral-100 text-neutral-500 border-neutral-200'
      : 'bg-emerald-50 text-emerald-700 border-emerald-200';
  const chipText = pend.length
    ? `⚠ ${pend.length} pendência${pend.length > 1 ? 's' : ''}`
    : opcional
      ? 'Opcional'
      : '✓ Completo';

  return (
    <section id={id} className={`bg-card border rounded-xl overflow-hidden transition-colors ${aberta ? 'border-i9/40 shadow-sm' : 'border-line'}`}>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={aberta}
        className="w-full grid grid-cols-[28px,1fr,auto,16px] gap-3 items-center px-5 py-4 text-left hover:bg-neutral-50"
      >
        <span className={`w-7 h-7 rounded-full grid place-items-center font-bold text-sm border ${completo ? 'bg-emerald-500 text-white border-emerald-500' : aberta ? 'text-i9 border-i9' : 'text-muted border-neutral-300'}`}>
          {numero}
        </span>
        <span className="flex flex-col min-w-0">
          <b className="text-sm text-i9 uppercase tracking-wider">{titulo}</b>
          <small className="text-xs text-muted truncate">{resumo}</small>
        </span>
        <span className={`text-[11px] font-bold px-2.5 py-1 rounded-full border ${chipCor} whitespace-nowrap`}>{chipText}</span>
        <ChevronRight size={16} className={`text-muted transition-transform ${aberta ? 'rotate-90' : ''}`} />
      </button>
      {aberta && (
        <div className="px-6 py-5 border-t border-line flex flex-col gap-4">
          {children}
        </div>
      )}
    </section>
  );
}

function Subtitulo({ children }: { children: React.ReactNode }) {
  return (
    <div className="text-xs font-bold text-ink uppercase tracking-wider pt-2 border-t border-dashed border-line flex items-center gap-2">
      {children}
    </div>
  );
}

function Continuar({ onClick }: { onClick: () => void }) {
  return (
    <div className="pt-3 border-t border-dashed border-line flex justify-end">
      <button
        type="button"
        onClick={onClick}
        className="text-i9 bg-i9-tint border border-i9/30 font-bold px-4 py-2 rounded-lg text-sm hover:bg-i9 hover:text-white transition-colors flex items-center gap-1"
      >
        Continuar <ChevronRight size={14} />
      </button>
    </div>
  );
}

function ModeloBloco({
  titulo, subtitulo, ligado, onToggleLigado, children,
}: {
  titulo: string;
  subtitulo: string;
  ligado: boolean;
  onToggleLigado: (v: boolean) => void;
  children: React.ReactNode;
}) {
  return (
    <div className={`rounded-xl border-2 p-4 flex flex-col gap-3 ${ligado ? 'border-i9/40 bg-white' : 'border-line bg-neutral-50'}`}>
      <div className="flex justify-between items-center gap-2 flex-wrap">
        <div>
          <b className="text-sm">{titulo}</b>
          <span className="text-xs text-muted ml-2">{subtitulo}</span>
        </div>
        <SwitchModelo ligado={ligado} onChange={onToggleLigado} label={titulo} />
      </div>
      {ligado ? (
        children
      ) : (
        <p className="text-xs text-muted">
          Desligada: a empresa não emite {titulo} e nada aqui é cobrado.
        </p>
      )}
    </div>
  );
}

function PassoCard({
  numero, titulo, descricao, feito, atual,
}: {
  numero: number;
  titulo: string;
  descricao: string;
  feito: boolean;
  atual: boolean;
}) {
  const base = 'flex gap-3 items-start rounded-xl border p-3';
  const cls = feito
    ? `${base} bg-emerald-50 border-emerald-200`
    : atual
      ? `${base} bg-white border-i9`
      : `${base} bg-neutral-50 border-line`;
  return (
    <li className={cls}>
      <span className={`shrink-0 w-7 h-7 rounded-full grid place-items-center font-bold text-xs border ${feito ? 'bg-emerald-500 text-white border-emerald-500' : atual ? 'text-i9 border-i9' : 'text-muted border-neutral-300'}`}>
        {numero}
      </span>
      <div className="flex flex-col gap-0.5 min-w-0">
        <b className="text-sm">{titulo}</b>
        <small className="text-xs text-muted leading-tight">{descricao}</small>
      </div>
    </li>
  );
}
