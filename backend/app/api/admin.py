"""Rotas master/admin — gerencia TODAS empresas de todos usuários.

Bootstrap manual (rodar UMA vez no MySQL):
    UPDATE usuarios SET is_admin = 1 WHERE email = 'seu@email.com';

Todas as rotas exigem `Depends(get_current_admin)` — HTTP 403 se o user
não tiver `is_admin=True`.

Escopo desta iteração:
  - Listar/bloquear/deletar (soft) empresas
  - Restaurar empresa soft-deletada
  - Métricas globais
  - Criar/editar/detalhar empresa + Usuario dono (email/senha/token)

FORA de escopo (deixar pra próxima):
  - Gerenciar usuários avulsos (sem empresa)
  - Ver notas de outros donos
  - Log de auditoria
"""
import re
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, EmailStr
from sqlalchemy import func
from sqlmodel import Session, select

from app.api.auth import get_current_admin
from app.core.crypto import encrypt_data, decrypt_data
from app.core.security import create_access_token, get_password_hash
from app.models.database import get_session
from app.models.empresa import Empresa
from app.models.nota import Nota
from app.models.regra_fiscal import RegraFiscal
from app.models.usuario import Usuario
from app.services.acbr_api import ACBrAPIService

# Impersonation admin → dono via mesmo mecanismo do SSO (JWT curto).
# 15min é o suficiente pra o admin abrir a empresa e fazer o que precisa,
# sem manter uma "sessão sombra" ativa por muito tempo.
IMPERSONATE_JWT_TTL_MIN = 15

router = APIRouter(prefix="/admin", tags=["Admin (Master)"])


# ---------------------------------------------------------------------------
# Schemas
# ---------------------------------------------------------------------------

class DonoResponse(BaseModel):
    id: int
    nome: str
    email: str


class EmpresaAdminResponse(BaseModel):
    id: int
    cnpj: str
    razao_social: str
    nome_fantasia: Optional[str] = None
    cep: Optional[str] = None
    cidade: Optional[str] = None
    uf: Optional[str] = None
    dono: DonoResponse
    bloqueada: bool
    deletada_em: Optional[datetime] = None
    criado_em: datetime
    total_notas_mes: int = 0
    valor_total_mes: float = 0.0
    # Cert/ACBr — usado pelo painel admin pra banners e filtros
    certificado_vencimento: Optional[datetime] = None
    tem_certificado: bool = False
    acbr_sincronizado: bool = False
    acbr_ultimo_status: Optional[str] = None
    # Liberação de módulos (controlado pelo Master Admin)
    modulo_clientes: bool = True
    modulo_produtos: bool = True
    modulo_pdv: bool = True


class DonoDetalheResponse(DonoResponse):
    """Dono com token de integração — só o admin recebe esse payload."""
    token_integracao: Optional[str] = None
    ativo: bool = True
    # Senha revelada (Fernet decrypt). Só preenchida se o dono foi criado/alterado
    # após a feature de senha reversível. NUNCA incluir em response pro próprio dono.
    senha_revelada: Optional[str] = None


class EmpresaAdminDetalheResponse(EmpresaAdminResponse):
    """Detalhe completo da empresa pro painel de gerenciar (admin only).

    Devolve todo o cadastro fiscal + o dono com token de integração pra UI
    conseguir preencher o form de edição sem chamada extra."""
    inscricao_estadual: Optional[str] = None
    logradouro: Optional[str] = None
    numero: Optional[str] = None
    bairro: Optional[str] = None
    codigo_municipio: Optional[str] = None
    contato_telefone: Optional[str] = None
    contato_email: Optional[str] = None
    regime_tributario: str = "Simples Nacional"
    csc_id: Optional[str] = None
    serie_nfe: int = 1
    serie_nfce: int = 1
    proximo_nnf_inicial_nfe: Optional[int] = None
    proximo_nnf_inicial_nfce: Optional[int] = None
    codigo_cliente_innosystem: Optional[str] = None
    dono: DonoDetalheResponse
    certificado_emissor: Optional[str] = None
    certificado_sujeito: Optional[str] = None
    # Flags por modelo (NT 10 do mockup)
    emite_nfe: bool = True
    emite_nfce: bool = True
    # Logomarca (NT 8 do mockup)
    has_logo: bool = False
    logo_versao: int = 0


class EmpresaAdminCreate(BaseModel):
    """Payload de POST /admin/empresas — cria empresa + Usuario dono.

    Se `dono_email` já existe no banco, associa a empresa ao Usuario existente
    (sem trocar a senha). Senão cria Usuario novo com email/senha/nome.
    """
    # Empresa
    razao_social: str
    nome_fantasia: str
    cnpj: str
    inscricao_estadual: Optional[str] = None
    cep: Optional[str] = None
    logradouro: Optional[str] = None
    numero: Optional[str] = None
    bairro: Optional[str] = None
    cidade: Optional[str] = None
    codigo_municipio: Optional[str] = None
    uf: Optional[str] = None
    contato_telefone: Optional[str] = None
    contato_email: Optional[str] = None
    regime_tributario: str = "Simples Nacional"
    csc_id: Optional[str] = None
    csc_token: Optional[str] = None
    serie_nfe: int = 1
    serie_nfce: int = 1
    proximo_nnf_inicial_nfe: Optional[int] = None
    proximo_nnf_inicial_nfce: Optional[int] = None
    codigo_cliente_innosystem: Optional[str] = None
    bloqueada: bool = False
    # Flags por modelo (NT 10 mockup Cadastro v2)
    emite_nfe: bool = True
    emite_nfce: bool = True
    # Dono (acesso do cliente)
    dono_email: EmailStr
    dono_senha: Optional[str] = None  # obrigatória se dono_email for novo
    dono_nome: Optional[str] = None  # fallback: usa nome_fantasia


class EmpresaAdminUpdate(BaseModel):
    """Payload de PUT /admin/empresas/{id} — atualiza empresa + opcionalmente
    os campos do Usuario dono. Todos os campos são opcionais (patch)."""
    razao_social: Optional[str] = None
    nome_fantasia: Optional[str] = None
    cnpj: Optional[str] = None
    inscricao_estadual: Optional[str] = None
    cep: Optional[str] = None
    logradouro: Optional[str] = None
    numero: Optional[str] = None
    bairro: Optional[str] = None
    cidade: Optional[str] = None
    codigo_municipio: Optional[str] = None
    uf: Optional[str] = None
    contato_telefone: Optional[str] = None
    contato_email: Optional[str] = None
    regime_tributario: Optional[str] = None
    csc_id: Optional[str] = None
    csc_token: Optional[str] = None
    serie_nfe: Optional[int] = None
    serie_nfce: Optional[int] = None
    proximo_nnf_inicial_nfe: Optional[int] = None
    proximo_nnf_inicial_nfce: Optional[int] = None
    codigo_cliente_innosystem: Optional[str] = None
    bloqueada: Optional[bool] = None
    # Flags por modelo (NT 10 mockup Cadastro v2)
    emite_nfe: Optional[bool] = None
    emite_nfce: Optional[bool] = None
    # Dono — só atualiza se vier
    dono_email: Optional[EmailStr] = None
    dono_nome: Optional[str] = None
    dono_senha: Optional[str] = None  # se preenchida, troca a senha


class BloquearBody(BaseModel):
    bloqueada: bool


class ModulosBody(BaseModel):
    modulo_clientes: Optional[bool] = None
    modulo_produtos: Optional[bool] = None
    modulo_pdv: Optional[bool] = None


class NotasMesBreakdown(BaseModel):
    nfe: int = 0
    nfce: int = 0
    devolucao: int = 0


class TopEmpresa(BaseModel):
    empresa_id: int
    razao_social: str
    cnpj: str
    total_notas: int


class MetricasResponse(BaseModel):
    empresas_total: int
    empresas_ativas: int
    empresas_bloqueadas: int
    empresas_deletadas: int
    usuarios_total: int
    notas_mes: NotasMesBreakdown
    valor_total_mes: float
    top_5_empresas_por_notas: List[TopEmpresa]


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def _inicio_do_mes(agora: Optional[datetime] = None) -> datetime:
    # Timezone-aware UTC — SQLModel/SQLAlchemy recentes recusam datetime naive
    # em comparações (ValueError: "Datetime values must have timezone information").
    agora = agora or datetime.now(timezone.utc)
    return datetime(agora.year, agora.month, 1, tzinfo=timezone.utc)


def _garantir_token_integracao(usuario: Usuario, session: Session) -> None:
    """Gera token_integracao lazy — mesmo pattern de /auth/me. Idempotente."""
    if not usuario.token_integracao:
        usuario.token_integracao = secrets.token_urlsafe(32)
        session.add(usuario)


def _montar_detalhe(empresa: Empresa, dono: Usuario) -> EmpresaAdminDetalheResponse:
    """Serializa empresa + dono com token pro admin — evita duplicar
    a lista de campos em POST/PUT/GET."""
    return EmpresaAdminDetalheResponse(
        id=empresa.id,
        cnpj=empresa.cnpj,
        razao_social=empresa.razao_social,
        nome_fantasia=empresa.nome_fantasia,
        inscricao_estadual=empresa.inscricao_estadual,
        cep=empresa.cep,
        logradouro=empresa.logradouro,
        numero=empresa.numero,
        bairro=empresa.bairro,
        cidade=empresa.cidade,
        codigo_municipio=empresa.codigo_municipio,
        uf=empresa.uf,
        contato_telefone=empresa.contato_telefone,
        contato_email=empresa.contato_email,
        regime_tributario=empresa.regime_tributario,
        csc_id=empresa.csc_id,
        serie_nfe=empresa.serie_nfe,
        serie_nfce=empresa.serie_nfce,
        proximo_nnf_inicial_nfe=empresa.proximo_nnf_inicial_nfe,
        proximo_nnf_inicial_nfce=empresa.proximo_nnf_inicial_nfce,
        codigo_cliente_innosystem=empresa.codigo_cliente_innosystem,
        bloqueada=empresa.bloqueada,
        deletada_em=empresa.deletada_em,
        criado_em=empresa.criado_em,
        total_notas_mes=0,
        valor_total_mes=0.0,
        certificado_vencimento=empresa.certificado_vencimento,
        certificado_emissor=empresa.certificado_emissor,
        certificado_sujeito=empresa.certificado_sujeito,
        tem_certificado=bool(empresa.certificado_base64),
        acbr_sincronizado=empresa.acbr_sincronizado,
        acbr_ultimo_status=empresa.acbr_ultimo_status,
        emite_nfe=empresa.emite_nfe,
        emite_nfce=empresa.emite_nfce,
        has_logo=bool(empresa.logo_versao and empresa.logo_versao > 0),
        logo_versao=empresa.logo_versao or 0,
        dono=DonoDetalheResponse(
            id=dono.id,
            nome=dono.nome,
            email=dono.email,
            token_integracao=dono.token_integracao,
            ativo=dono.ativo,
            # Decrypt Fernet quando houver — Fernet decrypt é falível (chave
            # errada, token corrompido). Devolve None nesse caso em vez de 500.
            senha_revelada=_try_decrypt_senha(dono.senha_cifrada),
        ),
    )


def _try_decrypt_senha(cifrada: Optional[str]) -> Optional[str]:
    """Decrypt best-effort da senha cifrada. Retorna None em erro de chave.

    Risco documentado: expõe a senha pro admin. Rotacionar CERT_ENCRYPTION_KEY
    invalida todas de uma vez. Donos criados antes da feature têm `None`.
    """
    if not cifrada:
        return None
    try:
        return decrypt_data(cifrada)
    except Exception:  # noqa: BLE001 — qualquer falha vira "não disponível"
        return None


def _criar_regra_fiscal_padrao_local(empresa_id: int, session: Session) -> None:
    """Mesma regra default de empresas.py — inline pra não criar dep circular
    ao importar do módulo /empresas."""
    existe = session.exec(select(RegraFiscal).where(RegraFiscal.empresa_id == empresa_id)).first()
    if existe:
        return
    session.add(RegraFiscal(
        empresa_id=empresa_id,
        nome="Regra Fiscal Padrão (Simples Nacional — pós-Reforma 2026)",
        cfop="5102",
        ncm_padrao="61091000",
        origem_icms="0",
        cst_csosn="102",
        icms_aliquota=0.0,
        pis_cst="07",
        pis_aliquota=0.0,
        cofins_cst="07",
        cofins_aliquota=0.0,
        # Reforma Tributária — NULL por padrão para omitir bloco IBSCBS do
        # payload (_resolver_ibs_cbs só omite se TODOS NULL). Padrão alinhado
        # com Innobyte/Zirale/Denise/Victor/Sabrina. UI de regra fiscal permite
        # ativar depois se a empresa quiser emitir COM Reforma.
        cbs_cst=None,
        cbs_cclass_trib=None,
        cbs_aliquota=None,
        ibs_uf_aliquota=None,
        ibs_mun_aliquota=None,
        regime_monofasico=False,
        credito_presumido=False,
        diferimento=False,
        padrao=True,
        criado_em=datetime.utcnow(),
    ))
    session.commit()


# ---------------------------------------------------------------------------
# Rotas
# ---------------------------------------------------------------------------

@router.get("/empresas", response_model=List[EmpresaAdminResponse])
def listar_empresas_admin(
    incluir_deletadas: bool = False,
    session: Session = Depends(get_session),
    _admin: Usuario = Depends(get_current_admin),
):
    """Lista TODAS empresas do sistema (ignora usuario_id).

    - `incluir_deletadas=false` (default): esconde soft-deletadas.
    - `incluir_deletadas=true`: retorna tudo, inclusive lixeira.

    Cada empresa vem com:
      - `dono`: id/nome/email do usuário responsável
      - `total_notas_mes`: COUNT de notas do mês corrente (qualquer status ≠ rascunho)
      - `valor_total_mes`: SUM de valor_total do mês corrente
    """
    query = select(Empresa)
    if not incluir_deletadas:
        query = query.where(Empresa.deletada_em.is_(None))

    empresas = session.exec(query).all()
    if not empresas:
        return []

    # Buscar donos de uma vez
    dono_ids = {e.usuario_id for e in empresas}
    donos = session.exec(select(Usuario).where(Usuario.id.in_(dono_ids))).all()
    dono_map = {u.id: u for u in donos}

    # Agregar notas do mês por empresa (ignora rascunhos — não são fiscais)
    mes_inicio = _inicio_do_mes()
    empresa_ids = [e.id for e in empresas]
    if empresa_ids:
        agregado = session.exec(
            select(
                Nota.empresa_id,
                func.count(Nota.id).label("total"),
                func.coalesce(func.sum(Nota.valor_total), 0.0).label("valor"),
            )
            .where(
                Nota.empresa_id.in_(empresa_ids),
                Nota.criado_em >= mes_inicio,
                Nota.status != "rascunho",
            )
            .group_by(Nota.empresa_id)
        ).all()
    else:
        agregado = []

    agg_map = {row[0]: (row[1], float(row[2] or 0.0)) for row in agregado}

    resposta: List[EmpresaAdminResponse] = []
    for emp in empresas:
        dono = dono_map.get(emp.usuario_id)
        if not dono:
            # Empresa órfã (dono foi hard-deletado) — pula pra não quebrar response
            continue
        total, valor = agg_map.get(emp.id, (0, 0.0))
        resposta.append(EmpresaAdminResponse(
            id=emp.id,
            cnpj=emp.cnpj,
            razao_social=emp.razao_social,
            nome_fantasia=emp.nome_fantasia,
            cep=emp.cep,
            cidade=emp.cidade,
            uf=emp.uf,
            dono=DonoResponse(id=dono.id, nome=dono.nome, email=dono.email),
            bloqueada=emp.bloqueada,
            deletada_em=emp.deletada_em,
            criado_em=emp.criado_em,
            total_notas_mes=total,
            valor_total_mes=valor,
            certificado_vencimento=emp.certificado_vencimento,
            tem_certificado=bool(emp.certificado_base64),
            acbr_sincronizado=emp.acbr_sincronizado,
            acbr_ultimo_status=emp.acbr_ultimo_status,
            modulo_clientes=emp.modulo_clientes,
            modulo_produtos=emp.modulo_produtos,
            modulo_pdv=emp.modulo_pdv,
        ))
    return resposta


@router.patch("/empresas/{empresa_id}/bloquear")
def bloquear_empresa(
    empresa_id: int,
    body: BloquearBody,
    session: Session = Depends(get_session),
    _admin: Usuario = Depends(get_current_admin),
):
    """Flip do flag `bloqueada`. Não afeta histórico fiscal — apenas trava
    novas emissões (`/emitir`, `/receber-venda`, etc.)."""
    empresa = session.get(Empresa, empresa_id)
    if not empresa:
        raise HTTPException(status_code=404, detail="Empresa não encontrada.")
    empresa.bloqueada = body.bloqueada
    session.add(empresa)
    session.commit()
    return {"ok": True, "empresa_id": empresa_id, "bloqueada": empresa.bloqueada}


@router.patch("/empresas/{empresa_id}/modulos")
def atualizar_modulos_empresa(
    empresa_id: int,
    body: ModulosBody,
    session: Session = Depends(get_session),
    _admin: Usuario = Depends(get_current_admin),
):
    """Libera/bloqueia os módulos Clientes/Produtos/PDV da empresa.
    Campos omitidos no body não alteram o flag correspondente."""
    empresa = session.get(Empresa, empresa_id)
    if not empresa:
        raise HTTPException(status_code=404, detail="Empresa não encontrada.")
    if body.modulo_clientes is not None:
        empresa.modulo_clientes = body.modulo_clientes
    if body.modulo_produtos is not None:
        empresa.modulo_produtos = body.modulo_produtos
    if body.modulo_pdv is not None:
        empresa.modulo_pdv = body.modulo_pdv
    session.add(empresa)
    session.commit()
    return {
        "ok": True,
        "empresa_id": empresa_id,
        "modulo_clientes": empresa.modulo_clientes,
        "modulo_produtos": empresa.modulo_produtos,
        "modulo_pdv": empresa.modulo_pdv,
    }


@router.delete("/empresas/{empresa_id}")
def deletar_empresa_admin(
    empresa_id: int,
    session: Session = Depends(get_session),
    _admin: Usuario = Depends(get_current_admin),
):
    """Soft-delete idempotente. Não apaga notas (obrigação fiscal 5 anos).
    Empresa some da listagem do dono; ainda visível em
    `GET /admin/empresas?incluir_deletadas=true`."""
    empresa = session.get(Empresa, empresa_id)
    if not empresa:
        raise HTTPException(status_code=404, detail="Empresa não encontrada.")
    if empresa.deletada_em is None:
        empresa.deletada_em = datetime.utcnow()
        session.add(empresa)
        session.commit()
    return {"ok": True, "empresa_id": empresa_id, "deletada_em": empresa.deletada_em}


@router.post("/empresas/{empresa_id}/restaurar")
def restaurar_empresa(
    empresa_id: int,
    session: Session = Depends(get_session),
    _admin: Usuario = Depends(get_current_admin),
):
    """Desfaz soft-delete. Empresa volta a aparecer na listagem do dono."""
    empresa = session.get(Empresa, empresa_id)
    if not empresa:
        raise HTTPException(status_code=404, detail="Empresa não encontrada.")
    empresa.deletada_em = None
    session.add(empresa)
    session.commit()
    return {"ok": True, "empresa_id": empresa_id}


@router.get("/empresas/{empresa_id}", response_model=EmpresaAdminDetalheResponse)
def detalhe_empresa_admin(
    empresa_id: int,
    session: Session = Depends(get_session),
    _admin: Usuario = Depends(get_current_admin),
):
    """Retorna a empresa completa + Usuario dono (com token_integracao).

    Endpoint dedicado pra tela de gerenciar do master — a versão normal
    /empresas/ não devolve `token_integracao` de outros donos."""
    empresa = session.get(Empresa, empresa_id)
    if not empresa:
        raise HTTPException(status_code=404, detail="Empresa não encontrada.")
    dono = session.get(Usuario, empresa.usuario_id)
    if not dono:
        raise HTTPException(status_code=500, detail="Dono da empresa não existe (banco inconsistente).")
    _garantir_token_integracao(dono, session)
    session.commit()
    session.refresh(dono)
    return _montar_detalhe(empresa, dono)


@router.post("/empresas", response_model=EmpresaAdminDetalheResponse)
async def criar_empresa_admin(
    payload: EmpresaAdminCreate,
    session: Session = Depends(get_session),
    _admin: Usuario = Depends(get_current_admin),
):
    """Cria empresa + Usuario dono (acesso do cliente).

    Regras:
    - Se `dono_email` já existe: associa empresa ao Usuario existente,
      ignora `dono_senha`/`dono_nome` (não sobrescreve conta ativa).
    - Se `dono_email` é novo: exige `dono_senha`; usa `dono_nome` ou
      cai em `nome_fantasia`.
    - CNPJ único: 400 se já existir empresa (mesmo soft-deletada).
    - Sincroniza empresa + certificado (se subir cert depois) com a ACBr;
      falha reportada em `acbr_ultimo_status` sem bloquear o cadastro.
    """
    # CNPJ duplicado — evita empresa fantasma
    cnpj_limpo = payload.cnpj
    empresa_existente = session.exec(select(Empresa).where(Empresa.cnpj == cnpj_limpo)).first()
    if empresa_existente:
        raise HTTPException(status_code=400, detail=f"CNPJ {cnpj_limpo} já cadastrado (empresa #{empresa_existente.id}).")

    # Resolve/cria Usuario dono
    dono = session.exec(select(Usuario).where(Usuario.email == payload.dono_email)).first()
    if dono is None:
        if not payload.dono_senha or len(payload.dono_senha) < 6:
            raise HTTPException(status_code=400, detail="Senha do dono é obrigatória (mín. 6 caracteres) quando o e-mail não existe ainda.")
        dono = Usuario(
            nome=(payload.dono_nome or payload.nome_fantasia or payload.razao_social)[:100],
            email=payload.dono_email,
            senha_hash=get_password_hash(payload.dono_senha),
            # NT 3 mockup Cadastro v2: senha cifrada reversível pra admin revelar
            # depois com o 👁. Risco: se CERT_ENCRYPTION_KEY vazar, todas vazam.
            senha_cifrada=encrypt_data(payload.dono_senha),
            ativo=True,
        )
        session.add(dono)
        session.commit()
        session.refresh(dono)
    _garantir_token_integracao(dono, session)
    session.commit()
    session.refresh(dono)

    # Cria empresa
    empresa = Empresa(
        usuario_id=dono.id,
        razao_social=payload.razao_social,
        nome_fantasia=payload.nome_fantasia,
        cnpj=cnpj_limpo,
        inscricao_estadual=payload.inscricao_estadual,
        cep=payload.cep,
        logradouro=payload.logradouro,
        numero=payload.numero,
        bairro=payload.bairro,
        cidade=payload.cidade,
        codigo_municipio=payload.codigo_municipio,
        uf=payload.uf,
        contato_telefone=payload.contato_telefone,
        contato_email=payload.contato_email,
        regime_tributario=payload.regime_tributario,
        csc_id=payload.csc_id,
        csc_token=encrypt_data(payload.csc_token) if payload.csc_token else None,
        serie_nfe=payload.serie_nfe or 1,
        serie_nfce=payload.serie_nfce or 1,
        proximo_nnf_inicial_nfe=payload.proximo_nnf_inicial_nfe,
        proximo_nnf_inicial_nfce=payload.proximo_nnf_inicial_nfce,
        codigo_cliente_innosystem=payload.codigo_cliente_innosystem,
        bloqueada=payload.bloqueada,
        emite_nfe=payload.emite_nfe,
        emite_nfce=payload.emite_nfce,
    )
    session.add(empresa)
    session.commit()
    session.refresh(empresa)

    _criar_regra_fiscal_padrao_local(empresa.id, session)

    # Sincroniza cadastral com ACBr — falha vira status, não bloqueia.
    acbr = ACBrAPIService()
    try:
        ok, res = await acbr.sincronizar_empresa_acbr(empresa)
    except ValueError as ve:
        # Cadastro incompleto (ex: codigo_municipio ausente) — 400 com mensagem clara.
        raise HTTPException(status_code=400, detail=str(ve))
    empresa.acbr_sincronizado = ok
    empresa.acbr_ultimo_status = (
        res.get("motivo") or res.get("status") or "Sincronizado"
        if ok else f"Erro sync: {res.get('erro') or res.get('status_code') or res}"
    )
    session.add(empresa)
    session.commit()
    session.refresh(empresa)

    return _montar_detalhe(empresa, dono)


@router.put("/empresas/{empresa_id}", response_model=EmpresaAdminDetalheResponse)
async def atualizar_empresa_admin(
    empresa_id: int,
    payload: EmpresaAdminUpdate,
    session: Session = Depends(get_session),
    _admin: Usuario = Depends(get_current_admin),
):
    """Atualiza empresa + opcionalmente os dados do Usuario dono.

    - Campos vazios são ignorados (patch).
    - `dono_email`: se preenchido e diferente do atual, reatribui a empresa
      a esse email (cria Usuario novo se não existir E `dono_senha` vier).
    - `dono_senha`: troca a senha do dono atual (ou do novo).
    - Sincronização ACBr é rodada no fim (mesmo pattern do PUT /empresas/).
    """
    empresa = session.get(Empresa, empresa_id)
    if not empresa:
        raise HTTPException(status_code=404, detail="Empresa não encontrada.")

    dono = session.get(Usuario, empresa.usuario_id)
    if not dono:
        raise HTTPException(status_code=500, detail="Dono da empresa não existe (banco inconsistente).")

    # Reatribuição de dono (troca de email)
    if payload.dono_email and payload.dono_email != dono.email:
        outro = session.exec(select(Usuario).where(Usuario.email == payload.dono_email)).first()
        if outro is None:
            if not payload.dono_senha or len(payload.dono_senha) < 6:
                raise HTTPException(status_code=400, detail="Senha é obrigatória (mín. 6) quando o novo e-mail ainda não existe.")
            outro = Usuario(
                nome=(payload.dono_nome or empresa.nome_fantasia or empresa.razao_social)[:100],
                email=payload.dono_email,
                senha_hash=get_password_hash(payload.dono_senha),
                senha_cifrada=encrypt_data(payload.dono_senha),
                ativo=True,
            )
            session.add(outro)
            session.commit()
            session.refresh(outro)
        _garantir_token_integracao(outro, session)
        session.commit()
        session.refresh(outro)
        empresa.usuario_id = outro.id
        dono = outro

    # Atualiza dono atual
    if payload.dono_nome:
        dono.nome = payload.dono_nome
    if payload.dono_senha and len(payload.dono_senha) >= 6:
        dono.senha_hash = get_password_hash(payload.dono_senha)
        # Mantém versão cifrada reversível sincronizada com a hash
        dono.senha_cifrada = encrypt_data(payload.dono_senha)
    session.add(dono)

    # Atualiza empresa (patch)
    campos_empresa = payload.dict(
        exclude_unset=True,
        exclude={"dono_email", "dono_nome", "dono_senha"},
    )
    if "csc_token" in campos_empresa and campos_empresa["csc_token"]:
        campos_empresa["csc_token"] = encrypt_data(campos_empresa["csc_token"])
    elif "csc_token" in campos_empresa and not campos_empresa["csc_token"]:
        # string vazia = "não alterar" (mesmo pattern do form legado)
        del campos_empresa["csc_token"]
    for k, v in campos_empresa.items():
        setattr(empresa, k, v)

    # Sincroniza cadastral com ACBr
    acbr = ACBrAPIService()
    try:
        ok, res = await acbr.sincronizar_empresa_acbr(empresa)
    except ValueError as ve:
        raise HTTPException(status_code=400, detail=str(ve))
    empresa.acbr_sincronizado = ok
    empresa.acbr_ultimo_status = (
        res.get("motivo") or res.get("status") or "Sincronizado"
        if ok else f"Erro sync: {res.get('erro') or res.get('status_code') or res}"
    )

    session.add(empresa)
    session.commit()
    session.refresh(empresa)
    session.refresh(dono)

    return _montar_detalhe(empresa, dono)


class ImpersonateResponse(BaseModel):
    """Payload devolvido pro admin abrir a empresa como se fosse o dono."""
    sso_url: str  # /sso?token=<jwt>&redirect=/emitir&empresa_id=<id>
    dono_email: str
    empresa_id: int
    expires_in: int  # segundos


@router.post("/empresas/{empresa_id}/impersonate", response_model=ImpersonateResponse)
def impersonate_dono(
    empresa_id: int,
    session: Session = Depends(get_session),
    admin: Usuario = Depends(get_current_admin),
):
    """Devolve uma URL SSO pro admin abrir a empresa como se fosse o dono.

    Fluxo: master clica em "Acessar emissor" → frontend chama esta rota →
    recebe `sso_url` com JWT curto do dono → abre em nova aba. A nova aba
    passa por `/sso?token=...` que grava a sessão e navega pro `/emitir`
    já filtrado pela empresa (via `empresa_id=<id>` na query).

    JWT tem TTL de 15min e claim `origin=admin_impersonate` +
    `impersonated_by=<admin.email>` pra auditoria (aparece em log de acesso
    e no payload do próprio token — não é escondido do usuário).
    """
    empresa = session.get(Empresa, empresa_id)
    if not empresa:
        raise HTTPException(status_code=404, detail="Empresa não encontrada.")
    dono = session.get(Usuario, empresa.usuario_id)
    if not dono:
        raise HTTPException(status_code=500, detail="Dono da empresa não existe (banco inconsistente).")

    ttl = timedelta(minutes=IMPERSONATE_JWT_TTL_MIN)
    token = create_access_token(
        data={
            "sub": dono.email,
            "origin": "admin_impersonate",
            "impersonated_by": admin.email,
        },
        expires_delta=ttl,
    )
    # A tela SSO faz replace da URL (token some do histórico); o empresa_id
    # segue como query pra o /emitir abrir na empresa certa.
    sso_url = f"/sso?token={token}&redirect=/emitir&empresa_id={empresa.id}"

    return ImpersonateResponse(
        sso_url=sso_url,
        dono_email=dono.email,
        empresa_id=empresa.id,
        expires_in=int(ttl.total_seconds()),
    )


@router.get("/metricas", response_model=MetricasResponse)
def metricas_globais(
    session: Session = Depends(get_session),
    _admin: Usuario = Depends(get_current_admin),
):
    """Cards de dashboard admin: contadores de empresas, notas do mês por
    modelo, valor total do mês, top 5 empresas por volume."""
    empresas = session.exec(select(Empresa)).all()
    empresas_total = len(empresas)
    empresas_ativas = sum(1 for e in empresas if not e.bloqueada and e.deletada_em is None)
    empresas_bloqueadas = sum(1 for e in empresas if e.bloqueada and e.deletada_em is None)
    empresas_deletadas = sum(1 for e in empresas if e.deletada_em is not None)

    usuarios_total = session.exec(select(func.count(Usuario.id))).one()

    mes_inicio = _inicio_do_mes()

    # Notas do mês agrupadas por modelo e finalidade (para separar devolução)
    notas_mes = session.exec(
        select(Nota).where(
            Nota.criado_em >= mes_inicio,
            Nota.status != "rascunho",
        )
    ).all()

    breakdown = NotasMesBreakdown()
    valor_total_mes = 0.0
    for n in notas_mes:
        valor_total_mes += float(n.valor_total or 0.0)
        if n.finalidade == 4:
            breakdown.devolucao += 1
        elif n.modelo == "55":
            breakdown.nfe += 1
        elif n.modelo == "65":
            breakdown.nfce += 1

    # Top 5 empresas por notas do mês
    top = session.exec(
        select(
            Nota.empresa_id,
            func.count(Nota.id).label("total"),
        )
        .where(
            Nota.criado_em >= mes_inicio,
            Nota.status != "rascunho",
            Nota.empresa_id.is_not(None),
        )
        .group_by(Nota.empresa_id)
        .order_by(func.count(Nota.id).desc())
        .limit(5)
    ).all()

    top_5: List[TopEmpresa] = []
    if top:
        emp_map = {e.id: e for e in empresas}
        for row in top:
            emp_id, total = row[0], row[1]
            emp = emp_map.get(emp_id)
            if not emp:
                continue
            top_5.append(TopEmpresa(
                empresa_id=emp_id,
                razao_social=emp.razao_social,
                cnpj=emp.cnpj,
                total_notas=total,
            ))

    return MetricasResponse(
        empresas_total=empresas_total,
        empresas_ativas=empresas_ativas,
        empresas_bloqueadas=empresas_bloqueadas,
        empresas_deletadas=empresas_deletadas,
        usuarios_total=int(usuarios_total or 0),
        notas_mes=breakdown,
        valor_total_mes=round(valor_total_mes, 2),
        top_5_empresas_por_notas=top_5,
    )


# ---------------------------------------------------------------------------
# Auditoria SEFAZ — cruza DB local vs ACBr/SEFAZ por empresa e período
# ---------------------------------------------------------------------------
# Motivação (2026-12-16): contador de uma empresa reportou valor de
# notas emitidas no mês diferente do que o sistema mostrava. Causa foi
# combinação de (a) cancelamento rejeitado pela SEFAZ (>30min) persistido
# como "cancelada" local e (b) nNF duplicada por timeout na emissão
# (SEFAZ autorizou duas notas idênticas, sistema só registrou uma).
# Este endpoint automatiza a varredura pra qualquer empresa/período.

class NotaDivergente(BaseModel):
    numero: int
    serie: int
    valor: float
    data_emissao: Optional[str] = None
    chave_acesso: Optional[str] = None
    acbr_id: Optional[str] = None
    id_local: Optional[int] = None
    status_local: Optional[str] = None
    status_sefaz: Optional[str] = None


class ResumoModelo(BaseModel):
    local_autorizadas_qtd: int = 0
    local_autorizadas_valor: float = 0.0
    local_canceladas_qtd: int = 0
    local_canceladas_valor: float = 0.0
    sefaz_autorizadas_qtd: int = 0
    sefaz_autorizadas_valor: float = 0.0
    sefaz_canceladas_qtd: int = 0
    valor_risco: float = 0.0
    faltam_no_sistema: List[NotaDivergente] = []
    canceladas_divergentes: List[NotaDivergente] = []
    faltam_no_sefaz: List[NotaDivergente] = []


class AuditSefazResponse(BaseModel):
    empresa_id: int
    empresa_nome: str
    cnpj: str
    periodo_inicio: str
    periodo_fim: str
    modelos: Dict[str, ResumoModelo]
    resumo: Dict[str, float]


# BRT (UTC-3) → janela UTC pra cobrir o dia inteiro sem perder notas que
# nasceram entre 21h e 00h BRT e ficam registradas como dia seguinte UTC
# (o bug que fez a Querida Jo "perder" R$1.113 em novembro no relatório).
BRT_OFFSET_HOURS = 3


def _janela_brt_para_utc(data_inicio: str, data_fim: str) -> tuple[datetime, datetime]:
    """Converte YYYY-MM-DD BRT → range UTC. `data_fim` é inclusive (até 23:59:59 BRT)."""
    try:
        d_ini = datetime.strptime(data_inicio, "%Y-%m-%d")
        d_fim = datetime.strptime(data_fim, "%Y-%m-%d")
    except ValueError:
        raise HTTPException(status_code=400, detail="Datas no formato YYYY-MM-DD.")
    if d_fim < d_ini:
        raise HTTPException(status_code=400, detail="data_fim anterior a data_inicio.")
    utc_ini = d_ini + timedelta(hours=BRT_OFFSET_HOURS)
    utc_fim = d_fim + timedelta(days=1, hours=BRT_OFFSET_HOURS)  # exclusive
    return utc_ini, utc_fim


async def _listar_acbr_paginado(
    cli: httpx.AsyncClient,
    base_url: str,
    headers: Dict[str, str],
    recurso: str,
    cnpj: str,
    ambiente: str = "producao",
) -> List[Dict[str, Any]]:
    """Paginação OData `$top=100 + $skip` até esvaziar. Cap defensivo 5k notas."""
    items: List[Dict[str, Any]] = []
    skip = 0
    page = 100
    while skip < 5000:
        try:
            r = await cli.get(
                f"{base_url}/{recurso}",
                params={"cpf_cnpj": cnpj, "ambiente": ambiente,
                        "$top": page, "$skip": skip},
                headers=headers,
                timeout=30.0,
            )
        except httpx.RequestError:
            break
        if r.status_code != 200:
            break
        data = r.json().get("data", []) if isinstance(r.json(), dict) else []
        if not data:
            break
        items.extend(data)
        if len(data) < page:
            break
        skip += page
    return items


def _dentro_janela(data_emissao_iso: Optional[str], utc_ini: datetime, utc_fim: datetime) -> bool:
    if not data_emissao_iso:
        return False
    try:
        # ACBr devolve "2026-11-26T17:29:38Z"
        dt_str = data_emissao_iso.replace("Z", "+00:00")
        dt = datetime.fromisoformat(dt_str).replace(tzinfo=None)
    except ValueError:
        return False
    return utc_ini <= dt < utc_fim


@router.get("/sefaz-audit", response_model=AuditSefazResponse)
async def auditoria_sefaz(
    empresa_id: int = Query(..., description="ID da empresa pra auditar"),
    data_inicio: str = Query(..., description="YYYY-MM-DD (BRT)"),
    data_fim: str = Query(..., description="YYYY-MM-DD (BRT, inclusive)"),
    modelo: str = Query("todos", pattern="^(55|65|todos)$"),
    session: Session = Depends(get_session),
    _admin: Usuario = Depends(get_current_admin),
):
    """Cruza DB local vs ACBr/SEFAZ pra uma empresa no período.

    Detecta 3 tipos de divergência:
    - **faltam_no_sistema**: notas AUTORIZADAS na SEFAZ que não estão no DB
      (emissão duplicada por timeout, ou importada por fora)
    - **canceladas_divergentes**: notas marcadas como `cancelada` local mas
      que a SEFAZ continua autorizando (cancelamento rejeitado por prazo
      ou outro motivo — cStat 501 típico em NFC-e >30min)
    - **faltam_no_sefaz**: notas `autorizada` local sem equivalente ACBr
      (sync pendente ou nota órfã)

    `valor_risco` = soma dos valores das 2 primeiras categorias — é a
    diferença que o contador vai cobrar.
    """
    empresa = session.get(Empresa, empresa_id)
    if not empresa:
        raise HTTPException(status_code=404, detail="Empresa não encontrada.")
    cnpj = re.sub(r"\D", "", empresa.cnpj or "")
    if len(cnpj) != 14:
        raise HTTPException(status_code=400, detail=f"CNPJ inválido: {empresa.cnpj}")

    utc_ini, utc_fim = _janela_brt_para_utc(data_inicio, data_fim)

    # Quais modelos consultar — respeita flags emite_nfe/emite_nfce
    modelos_pedidos: List[str] = []
    if modelo in ("55", "todos") and empresa.emite_nfe:
        modelos_pedidos.append("55")
    if modelo in ("65", "todos") and empresa.emite_nfce:
        modelos_pedidos.append("65")
    if not modelos_pedidos:
        raise HTTPException(
            status_code=400,
            detail=f"Empresa não emite modelo {modelo} (emite_nfe={empresa.emite_nfe}, emite_nfce={empresa.emite_nfce}).",
        )

    svc = ACBrAPIService()
    try:
        token = await svc._get_access_token()
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"Falha ao autenticar com ACBr: {e}")
    headers = {"Authorization": f"Bearer {token}"}

    por_modelo: Dict[str, ResumoModelo] = {}

    async with httpx.AsyncClient() as cli:
        for mod in modelos_pedidos:
            recurso = "nfe" if mod == "55" else "nfce"
            # --- Local
            local_rows = session.exec(
                select(
                    Nota.id, Nota.numero, Nota.serie, Nota.status,
                    Nota.valor_total, Nota.chave_acesso, Nota.acbr_id, Nota.criado_em,
                ).where(
                    Nota.empresa_id == empresa_id,
                    Nota.modelo == mod,
                    Nota.numero.is_not(None),
                    Nota.criado_em >= utc_ini,
                    Nota.criado_em < utc_fim,
                )
            ).all()
            local_idx: Dict[tuple, Dict[str, Any]] = {}
            for row in local_rows:
                key = (int(row[1]), int(row[2] or 1))
                local_idx[key] = {
                    "id_local": row[0],
                    "status": row[3],
                    "valor": float(row[4] or 0.0),
                    "chave": row[5],
                    "acbr_id": row[6],
                    "criado_em": row[7],
                }

            # --- ACBr/SEFAZ (lista tudo da empresa, filtra por data no cliente)
            sefaz_items_all = await _listar_acbr_paginado(
                cli, svc.base_url, headers, recurso, cnpj,
            )
            sefaz_idx: Dict[tuple, Dict[str, Any]] = {}
            for it in sefaz_items_all:
                n = int(it.get("numero") or 0)
                s = int(it.get("serie") or 0)
                if not n or not s:
                    continue
                if not _dentro_janela(it.get("data_emissao"), utc_ini, utc_fim):
                    continue
                sefaz_idx[(n, s)] = it

            resumo = ResumoModelo()
            # Agregados local
            for v in local_idx.values():
                if v["status"] == "autorizada":
                    resumo.local_autorizadas_qtd += 1
                    resumo.local_autorizadas_valor += v["valor"]
                elif v["status"] == "cancelada":
                    resumo.local_canceladas_qtd += 1
                    resumo.local_canceladas_valor += v["valor"]
            # Agregados SEFAZ
            for it in sefaz_idx.values():
                st = it.get("status")
                v_ = float(it.get("valor_total") or 0.0)
                if st == "autorizado":
                    resumo.sefaz_autorizadas_qtd += 1
                    resumo.sefaz_autorizadas_valor += v_
                elif st == "cancelado":
                    resumo.sefaz_canceladas_qtd += 1

            # Divergências
            for key, it in sefaz_idx.items():
                if it.get("status") != "autorizado":
                    continue
                n, s = key
                v_ = float(it.get("valor_total") or 0.0)
                if key not in local_idx:
                    resumo.faltam_no_sistema.append(NotaDivergente(
                        numero=n, serie=s, valor=v_,
                        data_emissao=it.get("data_emissao"),
                        chave_acesso=it.get("chave_acesso") or it.get("chave"),
                        acbr_id=it.get("id"),
                        status_sefaz="autorizado",
                    ))
                    resumo.valor_risco += v_
                elif local_idx[key]["status"] == "cancelada":
                    lo = local_idx[key]
                    resumo.canceladas_divergentes.append(NotaDivergente(
                        numero=n, serie=s, valor=lo["valor"],
                        chave_acesso=lo["chave"],
                        acbr_id=lo["acbr_id"],
                        id_local=lo["id_local"],
                        status_local="cancelada",
                        status_sefaz="autorizado",
                    ))
                    resumo.valor_risco += lo["valor"]

            for key, lo in local_idx.items():
                if lo["status"] != "autorizada":
                    continue
                if key not in sefaz_idx:
                    n, s = key
                    resumo.faltam_no_sefaz.append(NotaDivergente(
                        numero=n, serie=s, valor=lo["valor"],
                        chave_acesso=lo["chave"],
                        acbr_id=lo["acbr_id"],
                        id_local=lo["id_local"],
                        status_local="autorizada",
                        status_sefaz=None,
                    ))

            # Round valores pra 2 casas (floats de float32 geram 219.90000000003)
            resumo.local_autorizadas_valor = round(resumo.local_autorizadas_valor, 2)
            resumo.local_canceladas_valor = round(resumo.local_canceladas_valor, 2)
            resumo.sefaz_autorizadas_valor = round(resumo.sefaz_autorizadas_valor, 2)
            resumo.valor_risco = round(resumo.valor_risco, 2)
            por_modelo[mod] = resumo

    resumo_global = {
        "local_total_autorizadas": round(sum(m.local_autorizadas_valor for m in por_modelo.values()), 2),
        "sefaz_total_autorizadas": round(sum(m.sefaz_autorizadas_valor for m in por_modelo.values()), 2),
        "valor_risco_total": round(sum(m.valor_risco for m in por_modelo.values()), 2),
        "diff_sefaz_menos_local": round(
            sum(m.sefaz_autorizadas_valor for m in por_modelo.values())
            - sum(m.local_autorizadas_valor for m in por_modelo.values()),
            2,
        ),
    }

    return AuditSefazResponse(
        empresa_id=empresa.id,
        empresa_nome=empresa.nome_fantasia or empresa.razao_social,
        cnpj=cnpj,
        periodo_inicio=data_inicio,
        periodo_fim=data_fim,
        modelos=por_modelo,
        resumo=resumo_global,
    )
