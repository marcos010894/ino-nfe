"""Cadastro de Produto V1 — EAN lookup, NCM, grupos tributários, parâmetros, gravar."""
from __future__ import annotations

from typing import List, Optional
from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlmodel import Session, select
from pydantic import BaseModel

from app.models.database import get_session
from app.models.empresa import Empresa
from app.models.produto import Produto, NCM, CatalogoGtin
from app.models.regra_fiscal import RegraFiscal
from app.models.usuario import Usuario
from app.api.auth import get_current_user
from app.services.produto_rapido.gtin import limpar_gtin, gtin_valido, eh_interno
from app.services.produto_rapido.ncm import validar_ncm
from app.services.produto_rapido.parametros import (
    obter_parametros, salvar_parametros, normalizar_codigo,
    proximo_codigo, incrementar_seq,
)
from app.services.produto_rapido.cache import buscar_cache, salvar_cache
from app.services.produto_rapido.limite import verificar_limite
from app.services.produto_rapido.fontes import consultar_ean
from app.core.config import settings

router = APIRouter(prefix="/empresas/{empresa_id}", tags=["Produtos"])


# ---------- helpers ----------

def _verificar_empresa(empresa_id: int, session: Session, user: Usuario) -> Empresa:
    empresa = session.get(Empresa, empresa_id)
    if not empresa or (empresa.usuario_id != user.id and not user.is_admin):
        raise HTTPException(status_code=404, detail="Empresa não encontrada.")
    if empresa.deletada_em is not None:
        raise HTTPException(status_code=410, detail="Empresa deletada.")
    if empresa.bloqueada:
        raise HTTPException(status_code=403, detail="Empresa bloqueada.")
    if not empresa.modulo_produtos:
        raise HTTPException(status_code=403, detail="Módulo Produtos não liberado para esta empresa.")
    return empresa


# ---------- NCM (rota global — não precisa de empresa) ----------

ncm_router = APIRouter(tags=["Produtos"])


@ncm_router.get("/ncm/{codigo}")
def consultar_ncm(
    codigo: str,
    session: Session = Depends(get_session),
    _: Usuario = Depends(get_current_user),
):
    valido, descricao = validar_ncm(codigo, session)
    return {"valido": valido, "descricao": descricao}


# ---------- Parâmetros do código ----------

class ParametrosBody(BaseModel):
    minimo: int
    maximo: int
    tipo: str  # "numerico" | "alfanumerico"


@router.get("/produtos/parametros")
def get_parametros(
    empresa_id: int,
    session: Session = Depends(get_session),
    user: Usuario = Depends(get_current_user),
):
    _verificar_empresa(empresa_id, session, user)
    return obter_parametros(empresa_id, session)


@router.put("/produtos/parametros")
def put_parametros(
    empresa_id: int,
    body: ParametrosBody,
    session: Session = Depends(get_session),
    user: Usuario = Depends(get_current_user),
):
    _verificar_empresa(empresa_id, session, user)
    try:
        return salvar_parametros(empresa_id, body.minimo, body.maximo, body.tipo, session)
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))


@router.get("/produtos/proximo-codigo")
def get_proximo_codigo(
    empresa_id: int,
    session: Session = Depends(get_session),
    user: Usuario = Depends(get_current_user),
):
    _verificar_empresa(empresa_id, session, user)
    return {"codigo": proximo_codigo(empresa_id, session)}


# ---------- Grupos tributários (regras fiscais ativas da empresa) ----------

@router.get("/produtos/grupos-tributarios")
def listar_grupos(
    empresa_id: int,
    session: Session = Depends(get_session),
    user: Usuario = Depends(get_current_user),
):
    _verificar_empresa(empresa_id, session, user)
    regras = session.exec(
        select(RegraFiscal)
        .where(RegraFiscal.empresa_id == empresa_id)
        .order_by(RegraFiscal.padrao.desc(), RegraFiscal.nome)
    ).all()
    return [
        {"id": r.id, "nome": r.nome, "padrao": r.padrao, "cest": r.cest}
        for r in regras
    ]


# ---------- Consulta EAN ----------

@router.get("/produtos/ean/{codigo}")
async def get_ean(
    empresa_id: int,
    codigo: str,
    session: Session = Depends(get_session),
    user: Usuario = Depends(get_current_user),
):
    empresa = _verificar_empresa(empresa_id, session, user)
    gtin = limpar_gtin(codigo)

    if not gtin_valido(gtin):
        raise HTTPException(status_code=422, detail="EAN inválido.")

    if not verificar_limite(empresa_id):
        raise HTTPException(status_code=429, detail="Limite de consultas atingido. Aguarde 1 minuto.")

    # Verifica se já está cadastrado nesta empresa
    existente = session.exec(
        select(Produto).where(Produto.empresa_id == empresa_id, Produto.ean == gtin)
    ).first()

    # Cache de 24 h
    cache = buscar_cache(gtin, session)
    if cache:
        return {
            "gtin": gtin,
            "campos": {k: v for k, v in cache.items() if k not in ("fonte",) and v},
            "origens": {k: cache["fonte"] for k in ("nome", "ncm") if cache.get(k)},
            "ja_cadastrado": existente is not None,
        }

    # Busca em paralelo
    try:
        resultado = await consultar_ean(
            gtin=gtin,
            session=session,
            cpf_cnpj=empresa.cnpj,
            ambiente=settings.acbr_api_env,
        )
    except Exception:
        resultado = {"campos": {}, "origens": {}}

    # Persiste no cache se encontrou nome
    if resultado["campos"].get("nome"):
        fonte = resultado["origens"].get("nome", "catalogo")
        salvar_cache(
            gtin=gtin,
            nome=resultado["campos"]["nome"],
            ncm=resultado["campos"].get("ncm"),
            fonte=fonte,
            session=session,
        )

    return {
        "gtin": gtin,
        "campos": resultado["campos"],
        "origens": resultado["origens"],
        "ja_cadastrado": existente is not None,
    }


# ---------- Produtos cadastrados ----------

@router.get("/produtos")
def listar_produtos(
    empresa_id: int,
    q: Optional[str] = Query(None),
    skip: int = 0,
    limit: int = 50,
    session: Session = Depends(get_session),
    user: Usuario = Depends(get_current_user),
):
    _verificar_empresa(empresa_id, session, user)
    query = select(Produto).where(Produto.empresa_id == empresa_id)
    if q:
        like = f"%{q}%"
        from sqlmodel import or_
        query = query.where(
            or_(Produto.nome.ilike(like), Produto.codigo.ilike(like), Produto.ean.ilike(like))
        )
    query = query.order_by(Produto.criado_em.desc()).offset(skip).limit(limit)
    produtos = session.exec(query).all()
    return [_produto_dict(p) for p in produtos]


# ---------- Criar produto ----------

class ProdutoCreate(BaseModel):
    ean: Optional[str] = None
    codigo: Optional[str] = None  # se None, gera automático
    ncm_codigo: Optional[str] = None
    regra_fiscal_id: Optional[int] = None
    nome: str
    custo: Optional[float] = None
    venda: float


@router.post("/produtos", status_code=201)
def criar_produto(
    empresa_id: int,
    body: ProdutoCreate,
    session: Session = Depends(get_session),
    user: Usuario = Depends(get_current_user),
):
    empresa = _verificar_empresa(empresa_id, session, user)
    params = obter_parametros(empresa_id, session)

    # Validação EAN
    ean: Optional[str] = None
    if body.ean:
        g = limpar_gtin(body.ean)
        if not gtin_valido(g) and not eh_interno(g):
            raise HTTPException(status_code=422, detail="EAN inválido.")
        # Verifica duplicata
        dup = session.exec(
            select(Produto).where(Produto.empresa_id == empresa_id, Produto.ean == g)
        ).first()
        if dup:
            raise HTTPException(status_code=409, detail="EAN já cadastrado nesta empresa.")
        ean = g

    # Código do produto
    if body.codigo:
        codigo = normalizar_codigo(body.codigo, params["tipo"], params["maximo"])
    else:
        codigo = proximo_codigo(empresa_id, session)
        if not codigo:
            raise HTTPException(status_code=422, detail="Não foi possível gerar código automático. Configure os parâmetros.")

    if not codigo:
        raise HTTPException(status_code=422, detail="Código obrigatório.")

    # Verifica tamanho
    if len(codigo) < params["minimo"] or len(codigo) > params["maximo"]:
        raise HTTPException(
            status_code=422,
            detail=f"Código deve ter entre {params['minimo']} e {params['maximo']} caracteres."
        )

    # Duplicata de código
    dup_cod = session.exec(
        select(Produto).where(Produto.empresa_id == empresa_id, Produto.codigo == codigo)
    ).first()
    if dup_cod:
        raise HTTPException(status_code=409, detail="Código já cadastrado nesta empresa.")

    # Validação NCM
    ncm_codigo: Optional[str] = None
    if body.ncm_codigo:
        valido, _ = validar_ncm(body.ncm_codigo, session)
        if not valido:
            raise HTTPException(status_code=422, detail="NCM inválido.")
        ncm_codigo = body.ncm_codigo.replace(".", "")

    # Validação grupo tributário
    if body.regra_fiscal_id:
        regra = session.get(RegraFiscal, body.regra_fiscal_id)
        if not regra or regra.empresa_id != empresa_id:
            raise HTTPException(status_code=422, detail="Grupo tributário inválido.")

    # Venda > 0
    if body.venda <= 0:
        raise HTTPException(status_code=422, detail="Preço de venda deve ser maior que zero.")

    produto = Produto(
        empresa_id=empresa_id,
        ean=ean,
        codigo=codigo,
        ncm_codigo=ncm_codigo,
        regra_fiscal_id=body.regra_fiscal_id,
        nome=body.nome[:120],
        custo=body.custo,
        venda=body.venda,
        criado_em=datetime.utcnow(),
    )
    session.add(produto)

    # Alimenta o catálogo compartilhado (só nome + NCM, sem preço)
    if ean and body.nome:
        salvar_cache(
            gtin=ean,
            nome=body.nome[:120],
            ncm=ncm_codigo,
            fonte="cliente",
            session=session,
        )

    # Se usou código automático, incrementa sequência
    if not body.codigo:
        incrementar_seq(empresa_id, session)

    session.commit()
    session.refresh(produto)
    return _produto_dict(produto)


# ---------- Buscar / editar ----------

@router.get("/produtos/{produto_id}")
def obter_produto(
    empresa_id: int,
    produto_id: int,
    session: Session = Depends(get_session),
    user: Usuario = Depends(get_current_user),
):
    _verificar_empresa(empresa_id, session, user)
    produto = session.get(Produto, produto_id)
    if not produto or produto.empresa_id != empresa_id:
        raise HTTPException(status_code=404, detail="Produto não encontrado.")
    return _produto_dict(produto)


class ProdutoUpdate(BaseModel):
    ean: Optional[str] = None
    codigo: Optional[str] = None
    ncm_codigo: Optional[str] = None
    regra_fiscal_id: Optional[int] = None
    nome: Optional[str] = None
    custo: Optional[float] = None
    venda: Optional[float] = None


@router.put("/produtos/{produto_id}")
def atualizar_produto(
    empresa_id: int,
    produto_id: int,
    body: ProdutoUpdate,
    session: Session = Depends(get_session),
    user: Usuario = Depends(get_current_user),
):
    _verificar_empresa(empresa_id, session, user)
    produto = session.get(Produto, produto_id)
    if not produto or produto.empresa_id != empresa_id:
        raise HTTPException(status_code=404, detail="Produto não encontrado.")

    params = obter_parametros(empresa_id, session)

    # EAN — se mudou, revalidar + checar duplicata
    if body.ean is not None:
        if body.ean == "":
            produto.ean = None
        else:
            g = limpar_gtin(body.ean)
            if not gtin_valido(g) and not eh_interno(g):
                raise HTTPException(status_code=422, detail="EAN inválido.")
            dup = session.exec(
                select(Produto).where(
                    Produto.empresa_id == empresa_id,
                    Produto.ean == g,
                    Produto.id != produto_id,
                )
            ).first()
            if dup:
                raise HTTPException(status_code=409, detail="EAN já cadastrado nesta empresa.")
            produto.ean = g

    # Código — se mudou, revalidar + checar duplicata
    if body.codigo is not None and body.codigo != produto.codigo:
        codigo = normalizar_codigo(body.codigo, params["tipo"], params["maximo"])
        if not codigo:
            raise HTTPException(status_code=422, detail="Código obrigatório.")
        if len(codigo) < params["minimo"] or len(codigo) > params["maximo"]:
            raise HTTPException(
                status_code=422,
                detail=f"Código deve ter entre {params['minimo']} e {params['maximo']} caracteres."
            )
        dup_cod = session.exec(
            select(Produto).where(
                Produto.empresa_id == empresa_id,
                Produto.codigo == codigo,
                Produto.id != produto_id,
            )
        ).first()
        if dup_cod:
            raise HTTPException(status_code=409, detail="Código já cadastrado nesta empresa.")
        produto.codigo = codigo

    # NCM
    if body.ncm_codigo is not None:
        if body.ncm_codigo == "":
            produto.ncm_codigo = None
        else:
            valido, _ = validar_ncm(body.ncm_codigo, session)
            if not valido:
                raise HTTPException(status_code=422, detail="NCM inválido.")
            produto.ncm_codigo = body.ncm_codigo.replace(".", "")

    # Grupo tributário
    if body.regra_fiscal_id is not None:
        regra = session.get(RegraFiscal, body.regra_fiscal_id)
        if not regra or regra.empresa_id != empresa_id:
            raise HTTPException(status_code=422, detail="Grupo tributário inválido.")
        produto.regra_fiscal_id = body.regra_fiscal_id

    if body.nome is not None:
        produto.nome = body.nome[:120]

    if body.custo is not None:
        produto.custo = body.custo

    if body.venda is not None:
        if body.venda <= 0:
            raise HTTPException(status_code=422, detail="Preço de venda deve ser maior que zero.")
        produto.venda = body.venda

    session.add(produto)
    session.commit()
    session.refresh(produto)
    return _produto_dict(produto)


# ---------- Alterar status / excluir ----------

class StatusBody(BaseModel):
    ativo: bool


@router.patch("/produtos/{produto_id}/status")
def alterar_status(
    empresa_id: int,
    produto_id: int,
    body: StatusBody,
    session: Session = Depends(get_session),
    user: Usuario = Depends(get_current_user),
):
    _verificar_empresa(empresa_id, session, user)
    produto = session.get(Produto, produto_id)
    if not produto or produto.empresa_id != empresa_id:
        raise HTTPException(status_code=404, detail="Produto não encontrado.")
    produto.ativo = body.ativo
    session.add(produto)
    session.commit()
    session.refresh(produto)
    return _produto_dict(produto)


@router.delete("/produtos/{produto_id}", status_code=204)
def excluir_produto(
    empresa_id: int,
    produto_id: int,
    session: Session = Depends(get_session),
    user: Usuario = Depends(get_current_user),
):
    _verificar_empresa(empresa_id, session, user)
    produto = session.get(Produto, produto_id)
    if not produto or produto.empresa_id != empresa_id:
        raise HTTPException(status_code=404, detail="Produto não encontrado.")
    session.delete(produto)
    session.commit()


# ---------- helpers de resposta ----------

def _produto_dict(p: Produto) -> dict:
    return {
        "id": p.id,
        "empresa_id": p.empresa_id,
        "ean": p.ean,
        "codigo": p.codigo,
        "ncm_codigo": p.ncm_codigo,
        "regra_fiscal_id": p.regra_fiscal_id,
        "nome": p.nome,
        "custo": float(p.custo) if p.custo is not None else None,
        "venda": float(p.venda),
        "ativo": p.ativo,
        "criado_em": p.criado_em.isoformat() if p.criado_em else None,
    }
