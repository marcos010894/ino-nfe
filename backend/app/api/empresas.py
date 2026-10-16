from fastapi import APIRouter, Depends, HTTPException, UploadFile, File, Form
from sqlmodel import Session, select
from typing import List
from datetime import datetime
from app.models.database import get_session
from app.models.empresa import Empresa
from app.models.regra_fiscal import RegraFiscal
from app.models.usuario import Usuario
from app.schemas.empresa import EmpresaCreate, EmpresaUpdate, EmpresaResponse, CertificadoResponse
from app.api.auth import get_current_user
from app.core.crypto import encrypt_data, decrypt_data
from app.services.acbr_api import ACBrAPIService

router = APIRouter(prefix="/empresas", tags=["Empresas"])

def _extrair_msg_erro_acbr(res: dict) -> str:
    """Extrai a mensagem legível de um response de erro da ACBr API.

    Formatos observados em prod:
      - {"error": {"code": "ValidationFailed", "message": "..."}}  ← Keycloak/validação
      - {"erro": "connection timeout ..."}                          ← nosso wrapper de exceção
      - {"status_code": 400, "raw": "..."}                          ← body não-JSON
      - {"motivo": "..."} / {"status": "..."}                       ← sucesso mascarado
    """
    if not isinstance(res, dict):
        return str(res)
    err = res.get("error")
    if isinstance(err, dict) and err.get("message"):
        return str(err["message"])
    if res.get("erro"):
        return str(res["erro"])
    if res.get("motivo"):
        return str(res["motivo"])
    if res.get("raw"):
        return str(res["raw"])[:300]
    sc = res.get("status_code")
    return f"HTTP {sc}" if sc else str(res)[:300]


def format_empresa_response(empresa: Empresa) -> EmpresaResponse:
    return EmpresaResponse(
        **empresa.dict(),
        has_csc_token=bool(empresa.csc_token),
        has_certificado=bool(empresa.certificado_base64),
        has_logo=bool(empresa.logo_versao and empresa.logo_versao > 0),
    )

def _criar_regra_fiscal_padrao(empresa_id: int, session: Session):
    regra_existente = session.exec(select(RegraFiscal).where(RegraFiscal.empresa_id == empresa_id)).first()
    if not regra_existente:
        nova_regra = RegraFiscal(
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
            # Reforma Tributária — campos NULL por padrão para omitir o bloco
            # IBSCBS do payload (_resolver_ibs_cbs só omite se TODOS NULL).
            # Preencher aqui causava cStat 1023/1026 na 1ª emissão. Padrão
            # alinhado com Innobyte/Zirale/Denise/Victor/Sabrina (ver memory
            # project-regra-fiscal-seed-broken-reforma.md). Empresa que quiser
            # emitir COM Reforma edita a regra na UI depois.
            cbs_cst=None,
            cbs_cclass_trib=None,
            cbs_aliquota=None,
            ibs_uf_aliquota=None,
            ibs_mun_aliquota=None,
            regime_monofasico=False,
            credito_presumido=False,
            diferimento=False,
            padrao=True,
            criado_em=datetime.utcnow()
        )
        session.add(nova_regra)
        session.commit()

@router.get("/acbr/status")
async def testar_conexao_acbr(current_user: Usuario = Depends(get_current_user)):
    """Health-check real da ACBr API (OAuth2 + endpoint autenticado). Sem simulação."""
    acbr = ACBrAPIService()
    ok, res = await acbr.testar_conexao()
    if not ok:
        raise HTTPException(status_code=502, detail=res)
    return res


@router.get("/", response_model=List[EmpresaResponse])
def listar_empresas(session: Session = Depends(get_session), current_user: Usuario = Depends(get_current_user)):
    # Admin (painel master) enxerga TODAS as empresas — necessário pra ele conseguir
    # abrir /emitir?empresa_id=X em qualquer empresa via botão "Acessar emissor".
    query = select(Empresa).where(Empresa.deletada_em.is_(None))
    if not current_user.is_admin:
        query = query.where(Empresa.usuario_id == current_user.id)
    empresas = session.exec(query).all()
    return [format_empresa_response(emp) for emp in empresas]

@router.post("/", response_model=EmpresaResponse)
async def criar_empresa(emp_in: EmpresaCreate, session: Session = Depends(get_session), current_user: Usuario = Depends(get_current_user)):
    nova_empresa = Empresa(**emp_in.dict(exclude={"csc_token"}))
    nova_empresa.usuario_id = current_user.id
    if emp_in.csc_token:
        nova_empresa.csc_token = encrypt_data(emp_in.csc_token)
        
    session.add(nova_empresa)
    session.commit()
    session.refresh(nova_empresa)
    
    # Criar regra fiscal padrão automaticamente
    _criar_regra_fiscal_padrao(nova_empresa.id, session)
    
    # Sincronização inicial com ACBr (falhas de homologação são reportadas — sem simulação silenciosa)
    acbr_service = ACBrAPIService()
    try:
        ok, res = await acbr_service.sincronizar_empresa_acbr(nova_empresa)
    except ValueError as ve:
        raise HTTPException(status_code=400, detail=str(ve))
    nova_empresa.acbr_sincronizado = ok
    if ok:
        nova_empresa.acbr_ultimo_status = res.get("motivo") or res.get("status") or "Sincronizado"
    else:
        nova_empresa.acbr_ultimo_status = f"Erro sync: {res.get('erro') or res.get('status_code') or res}"
    session.add(nova_empresa)
    session.commit()
    session.refresh(nova_empresa)

    return format_empresa_response(nova_empresa)

@router.put("/{empresa_id}", response_model=EmpresaResponse)
async def atualizar_empresa(empresa_id: int, emp_in: EmpresaUpdate, session: Session = Depends(get_session), current_user: Usuario = Depends(get_current_user)):
    empresa = session.get(Empresa, empresa_id)
    if not empresa or (empresa.usuario_id != current_user.id and not current_user.is_admin):
        raise HTTPException(status_code=404, detail="Empresa não encontrada.")
        
    emp_data = emp_in.dict(exclude_unset=True)
    if "csc_token" in emp_data and emp_data["csc_token"]:
        emp_data["csc_token"] = encrypt_data(emp_data["csc_token"])
        
    for key, value in emp_data.items():
        setattr(empresa, key, value)
        
    # Sincronizar dados atualizados com ACBr (sem fallback simulado)
    acbr_service = ACBrAPIService()
    try:
        ok, res = await acbr_service.sincronizar_empresa_acbr(empresa)
    except ValueError as ve:
        raise HTTPException(status_code=400, detail=str(ve))
    empresa.acbr_sincronizado = ok
    if ok:
        empresa.acbr_ultimo_status = res.get("motivo") or res.get("status") or "Sincronizado"
    else:
        empresa.acbr_ultimo_status = f"Erro sync: {res.get('erro') or res.get('status_code') or res}"

    session.add(empresa)
    session.commit()
    session.refresh(empresa)

    return format_empresa_response(empresa)

@router.delete("/{empresa_id}")
def deletar_empresa(empresa_id: int, session: Session = Depends(get_session), current_user: Usuario = Depends(get_current_user)):
    """Soft-delete: mantém empresa + notas no banco (obrigação fiscal 5 anos),
    mas some da listagem do dono. Hard delete só via SQL manual do admin."""
    empresa = session.get(Empresa, empresa_id)
    if not empresa or (empresa.usuario_id != current_user.id and not current_user.is_admin):
        raise HTTPException(status_code=404, detail="Empresa não encontrada.")
    if empresa.deletada_em is None:
        empresa.deletada_em = datetime.utcnow()
        session.add(empresa)
        session.commit()
    return {"ok": True}

@router.post("/{empresa_id}/certificado", response_model=EmpresaResponse)
async def upload_certificado(
    empresa_id: int,
    file: UploadFile = File(...),
    senha: str = Form(...),
    session: Session = Depends(get_session),
    current_user: Usuario = Depends(get_current_user)
):
    empresa = session.get(Empresa, empresa_id)
    if not empresa or (empresa.usuario_id != current_user.id and not current_user.is_admin):
        raise HTTPException(status_code=404, detail="Empresa não encontrada.")
        
    from app.services.certificado_service import save_certificado_file, parse_certificado
    
    # Salvar arquivo fisicamente
    file_path = save_certificado_file(empresa.id, file)
    
    # Validar senha e ler metadados
    dados_cert = parse_certificado(file_path, senha)
    
    # Criptografar senha e salvar base64 no banco
    empresa.certificado_base64 = dados_cert["base64"]
    empresa.certificado_senha = encrypt_data(senha)
    empresa.certificado_vencimento = dados_cert["vencimento"]
    empresa.certificado_emissor = dados_cert["emissor"]
    empresa.certificado_sujeito = dados_cert["sujeito"]
    
    # Transmitir e vincular certificado à ACBr API (sem simulação em homologação)
    acbr_service = ACBrAPIService()
    ok, res = await acbr_service.enviar_certificado_acbr(empresa, dados_cert["base64"], senha)
    empresa.acbr_sincronizado = ok
    if ok:
        status_cert = f"Certificado: {res.get('motivo') or res.get('status') or 'Ativo no ACBr'}"

        # Cert ok → sobe também config NFC-e (se CSC cadastrado) e NF-e.
        # Sem isso o cliente cai em ConfigNfceNotFound / ConfigNfeNotFound
        # na 1ª emissão. Falhas aqui não bloqueiam o cert em si — reportam
        # no acbr_ultimo_status pra dono resolver via botão Sincronizar.
        if empresa.csc_id and empresa.csc_token:
            ok_nfce, res_nfce = await acbr_service.configurar_nfce_empresa(empresa)
            status_cert += " | NFC-e config OK" if ok_nfce else f" | NFC-e ERRO: {_extrair_msg_erro_acbr(res_nfce)}"

        ok_nfe, res_nfe = await acbr_service.configurar_nfe_empresa(empresa)
        status_cert += f" | NF-e config OK (CRT={res_nfe.get('CRT', '?')})" if ok_nfe else f" | NF-e ERRO: {_extrair_msg_erro_acbr(res_nfe)}"

        empresa.acbr_ultimo_status = status_cert
    else:
        msg = _extrair_msg_erro_acbr(res)
        empresa.acbr_ultimo_status = f"Erro certificado: {msg}"

    # Persistir cert local mesmo em falha — usuário pode corrigir CNPJ e reenviar
    # sem precisar refazer upload do .pfx.
    session.add(empresa)
    session.commit()
    session.refresh(empresa)

    if not ok:
        # Sem simulação silenciosa: SEFAZ/ACBr falhou de verdade → 400 com msg pro UI.
        raise HTTPException(status_code=400, detail=f"ACBr rejeitou o certificado: {_extrair_msg_erro_acbr(res)}")

    return format_empresa_response(empresa)

@router.post("/{empresa_id}/sincronizar-acbr", response_model=EmpresaResponse)
async def sincronizar_acbr(empresa_id: int, session: Session = Depends(get_session), current_user: Usuario = Depends(get_current_user)):
    """Força o teste e sincronização cadastral + certificado com a ACBr API."""
    empresa = session.get(Empresa, empresa_id)
    if not empresa or (empresa.usuario_id != current_user.id and not current_user.is_admin):
        raise HTTPException(status_code=404, detail="Empresa não encontrada.")
        
    # Gating NT 10: se os dois modelos estão desligados, não faz sentido ativar.
    if not empresa.emite_nfe and not empresa.emite_nfce:
        raise HTTPException(
            status_code=400,
            detail="Ligue a NF-e, a NFC-e ou as duas antes de ativar a emissão.",
        )

    acbr_service = ACBrAPIService()
    try:
        ok_emp, res_emp = await acbr_service.sincronizar_empresa_acbr(empresa)
    except ValueError as ve:
        raise HTTPException(status_code=400, detail=str(ve))

    if ok_emp:
        status_msg = res_emp.get("motivo") or res_emp.get("status") or "Dados sincronizados"
    else:
        status_msg = f"Erro sync: {_extrair_msg_erro_acbr(res_emp)}"

    # Coletar erros pra levantar 400 no fim (sem esconder falha em 200 OK).
    erros: list = []
    if not ok_emp:
        erros.append(f"empresa: {_extrair_msg_erro_acbr(res_emp)}")

    if empresa.certificado_base64 and empresa.certificado_senha:
        senha_descriptografada = decrypt_data(empresa.certificado_senha)
        ok_cert, res_cert = await acbr_service.enviar_certificado_acbr(empresa, empresa.certificado_base64, senha_descriptografada)
        ok_emp = ok_emp and ok_cert
        if ok_cert:
            status_msg += f" | Certificado: {res_cert.get('motivo') or res_cert.get('status') or 'Ativo'}"
        else:
            msg_cert = _extrair_msg_erro_acbr(res_cert)
            status_msg += f" | Erro cert: {msg_cert}"
            erros.append(f"certificado: {msg_cert}")

    # Configuração NFC-e: só se emite_nfce ligado + CSC cadastrado. Sem esse PUT
    # o ACBr rejeita a 1ª emissão com ConfigNfceNotFound mesmo com csc_id/token
    # no MySQL local. Ver: gap conhecido do sync ACBr (memory 2026-09-13).
    if empresa.emite_nfce and empresa.csc_id and empresa.csc_token:
        ok_nfce, res_nfce = await acbr_service.configurar_nfce_empresa(empresa)
        ok_emp = ok_emp and ok_nfce
        if ok_nfce:
            status_msg += " | NFC-e: config OK"
        else:
            msg_nfce = _extrair_msg_erro_acbr(res_nfce)
            status_msg += f" | Erro NFC-e: {msg_nfce}"
            erros.append(f"nfce: {msg_nfce}")

    # Configuração NF-e 55: só se emite_nfe ligado + cert presente.
    # CRT deriva de regime_tributario. Sem cert, pula pra evitar 404 ACBr.
    if empresa.emite_nfe and empresa.certificado_base64:
        ok_nfe, res_nfe = await acbr_service.configurar_nfe_empresa(empresa)
        ok_emp = ok_emp and ok_nfe
        if ok_nfe:
            status_msg += f" | NF-e: config OK (CRT={res_nfe.get('CRT', '?')})"
        else:
            msg_nfe = _extrair_msg_erro_acbr(res_nfe)
            status_msg += f" | Erro NF-e: {msg_nfe}"
            erros.append(f"nfe: {msg_nfe}")

    empresa.acbr_sincronizado = ok_emp
    empresa.acbr_ultimo_status = status_msg
    session.add(empresa)
    session.commit()
    session.refresh(empresa)

    if erros:
        raise HTTPException(status_code=400, detail="ACBr rejeitou sincronização — " + "; ".join(erros))

    return format_empresa_response(empresa)


# =========================================================================
# LOGOMARCA — NT 8 do mockup Cadastro v2 (2026-10-14)
# =========================================================================
import os
from pathlib import Path
from fastapi.responses import FileResponse
from app.services.logo_service import preparar_logo, LogoInvalida


_LOGO_ROOT = Path(__file__).resolve().parents[2] / "storage" / "logos"
_LOGO_VARIANTES = {"original", "a4", "cupom"}


def _logo_dir(empresa_id: int) -> Path:
    return _LOGO_ROOT / str(empresa_id)


def _get_empresa_owned(empresa_id: int, session: Session, current_user: Usuario) -> Empresa:
    empresa = session.get(Empresa, empresa_id)
    if not empresa or (empresa.usuario_id != current_user.id and not current_user.is_admin):
        raise HTTPException(status_code=404, detail="Empresa não encontrada.")
    return empresa


@router.post("/{empresa_id}/logo", response_model=EmpresaResponse)
async def enviar_logo(
    empresa_id: int,
    arquivo: UploadFile = File(..., alias="file"),
    session: Session = Depends(get_session),
    current_user: Usuario = Depends(get_current_user),
):
    """Upload da logomarca. Processa com Pillow e grava 3 arquivos em disco:
    original (normalizado), a4 (DANFE 600×300 color), cupom (NFC-e 384×120 B&W).

    O ACBr ainda não consome a logo nesta rodada — a config DANFE fica como
    próxima etapa. Arquivos ficam disponíveis em `GET /empresas/{id}/logo`.
    """
    empresa = _get_empresa_owned(empresa_id, session, current_user)
    src_bytes = await arquivo.read()

    try:
        original_png, a4_png, cupom_png, meta = preparar_logo(src_bytes)
    except LogoInvalida as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    pasta = _logo_dir(empresa_id)
    pasta.mkdir(parents=True, exist_ok=True)
    (pasta / "original.png").write_bytes(original_png)
    (pasta / "a4.png").write_bytes(a4_png)
    (pasta / "cupom.png").write_bytes(cupom_png)

    empresa.logo_versao = (empresa.logo_versao or 0) + 1
    empresa.logo_atualizado_em = datetime.utcnow()
    session.add(empresa)
    session.commit()
    session.refresh(empresa)

    resp = format_empresa_response(empresa)
    # Devolve meta extra sem poluir o schema público — o front usa só pra aviso.
    # Pydantic ignora chaves extras no response_model, mas vale documentar.
    return resp


@router.delete("/{empresa_id}/logo", response_model=EmpresaResponse)
def remover_logo(
    empresa_id: int,
    session: Session = Depends(get_session),
    current_user: Usuario = Depends(get_current_user),
):
    """Remove logo (3 arquivos) e zera logo_versao."""
    empresa = _get_empresa_owned(empresa_id, session, current_user)
    pasta = _logo_dir(empresa_id)
    if pasta.exists():
        for variante in _LOGO_VARIANTES:
            f = pasta / f"{variante}.png"
            if f.exists():
                f.unlink()
    empresa.logo_versao = 0
    empresa.logo_atualizado_em = None
    session.add(empresa)
    session.commit()
    session.refresh(empresa)
    return format_empresa_response(empresa)


@router.get("/{empresa_id}/logo")
def baixar_logo(
    empresa_id: int,
    variant: str = "original",
    session: Session = Depends(get_session),
    current_user: Usuario = Depends(get_current_user),
):
    """Devolve o PNG da variante escolhida (original | a4 | cupom)."""
    _get_empresa_owned(empresa_id, session, current_user)
    if variant not in _LOGO_VARIANTES:
        raise HTTPException(
            status_code=400,
            detail=f"variant inválido; use um de {sorted(_LOGO_VARIANTES)}.",
        )
    caminho = _logo_dir(empresa_id) / f"{variant}.png"
    if not caminho.exists():
        raise HTTPException(status_code=404, detail="Logomarca não cadastrada.")
    return FileResponse(
        str(caminho),
        media_type="image/png",
        filename=f"logo_{variant}.png",
    )

