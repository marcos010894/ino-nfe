"""PDV InnoFiscal — endpoints da tela de caixa (V1) e da tela Vendas (V1.1).

A tela /pdv (operador logado via JWT) manda a venda pra cá. O endpoint faz o
mesmo que POST /integracao/receber-venda (grava Nota status="rascunho" com o
json_venda no shape canônico ReceberVendaPayload), mas:

- autentica via get_current_user (JWT), não X-API-Key
- recebe `empresa_id` no path (o operador já escolheu empresa na topbar do PDV)
  e grava `nota.empresa_id` direto, pulando o passo de "escolher empresa" que
  o fluxo InnoSystem→/emitir faz
- reusa `_verificar_pendencia_fila_fiscal` pra manter a trava de fila
- redireciona pra /emitir?rascunho={id}&empresa_id={id} depois (feito no front)
"""
from __future__ import annotations

import json
import re
from datetime import date, datetime, time, timedelta, timezone
from typing import Any, Dict, List, Optional
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Body, Depends, Header, HTTPException, Query
from sqlmodel import Session, select

from app.api.auth import get_current_user
from app.api.integracao import _verificar_pendencia_fila_fiscal
from app.models.database import get_session
from app.models.empresa import Empresa
from app.models.nota import Nota
from app.models.usuario import Usuario
from app.schemas.nota import NotaResponse, ReceberVendaPayload
from app.services import pdv_caixa_service

# ---------------------------------------------------------------------------
# Tabelas auxiliares V1.1
# ---------------------------------------------------------------------------

# SEFAZ tPag → nome de exibição e grupo de forma de pagamento
_METODO_DISPLAY: Dict[str, str] = {
    '01': 'Dinheiro', '03': 'Crédito', '04': 'Débito',
    '05': 'Crediário', '17': 'PIX', '99': 'Vale',
}
_METODO_GRUPO: Dict[str, str] = {
    '01': 'dinheiro', '03': 'cartao', '04': 'cartao',
    '05': 'outros', '17': 'pix', '99': 'outros',
}
_GRUPOS: Dict[str, tuple] = {
    'pix': ('17',), 'dinheiro': ('01',),
    'cartao': ('03', '04'), 'outros': ('05', '99'),
}


# ---------------------------------------------------------------------------
# Helpers V1.1
# ---------------------------------------------------------------------------

def _centavos(valor_reais: float) -> int:
    return round(valor_reais * 100)


def _parse_venda(json_str: str) -> Dict[str, Any]:
    try:
        return json.loads(json_str)
    except Exception:
        return {}


def _status_tipo(status: str) -> str:
    if status == 'autorizada':
        return 'com_nota'
    if status == 'cancelada':
        return 'cancelada'
    return 'sem_nota'


def _periodo_utc(de: date, ate: date) -> tuple:
    """Converte datas locais (SP) em datetimes UTC naive para comparar com criado_em."""
    if ate < de:
        raise HTTPException(422, "A data final é anterior à inicial.")
    if (ate - de).days > 92:
        raise HTTPException(422, "Período máximo de 3 meses.")
    tz = ZoneInfo("America/Sao_Paulo")
    inicio = datetime.combine(de, time.min).replace(tzinfo=tz).astimezone(timezone.utc).replace(tzinfo=None)
    fim = datetime.combine(ate + timedelta(days=1), time.min).replace(tzinfo=tz).astimezone(timezone.utc).replace(tzinfo=None)
    return inicio, fim


def _endereco_empresa(e: Empresa) -> str:
    partes = [e.logradouro or '', e.numero or '', e.cidade or '', e.uf or '']
    return ', '.join(p for p in partes if p)


def _linha_venda(nota: Nota, venda: Dict[str, Any]) -> Dict[str, Any]:
    itens = venda.get('itens') or []
    pagamentos = venda.get('pagamentos') or []
    cliente_obj = venda.get('cliente') or {}
    cliente_nome = (cliente_obj.get('nome') or '') if isinstance(cliente_obj, dict) else ''
    if cliente_nome.lower() in ('consumidor', 'consumidor final', ''):
        cliente_nome = None

    nomes = [i.get('nome', '') for i in itens if isinstance(i, dict)]
    pecas = sum(int(i.get('quantidade', 0)) for i in itens if isinstance(i, dict))
    resumo = (nomes[0] + (f' +{len(nomes) - 1}' if len(nomes) > 1 else '')) if nomes else ''

    formas: List[str] = []
    for p in pagamentos:
        if not isinstance(p, dict) or (p.get('valor') or 0) <= 0:
            continue
        mp = p.get('meio_pagamento', '99')
        parcs = int(p.get('parcelas', 1) or 1)
        label = _METODO_DISPLAY.get(mp, mp)
        formas.append(f'{label} {parcs}x' if parcs > 1 else label)

    nota_obj = None
    if nota.status == 'autorizada' and nota.numero:
        modelo = 'NFC-e' if nota.modelo == '65' else 'NF-e'
        nota_obj = {'modelo': modelo, 'numero': nota.numero, 'id': nota.id}

    return {
        'numero': nota.id,
        'feita_em': nota.criado_em.isoformat() + 'Z',
        'cliente': cliente_nome,
        'pecas': pecas,
        'resumo_itens': resumo,
        'formas': formas,
        'total': _centavos(nota.valor_total),
        'nota': nota_obj,
        'cancelada': nota.status == 'cancelada',
    }


def _resumo_periodo(notas: List[Nota], vendas: List[Dict]) -> Dict[str, Any]:
    validas = [(n, v) for n, v in zip(notas, vendas) if n.status != 'cancelada']
    vendido = sum(_centavos(n.valor_total) for n, _ in validas)
    qtd = len(validas)
    canceladas = sum(1 for n in notas if n.status == 'cancelada')
    sem_nota = sum(1 for n, _ in validas if _status_tipo(n.status) == 'sem_nota')

    por_grupo: Dict[str, int] = {g: 0 for g in ('pix', 'dinheiro', 'cartao', 'outros')}
    troco_total = 0
    for nota, venda in validas:
        total_pago = 0
        for p in (venda.get('pagamentos') or []):
            if not isinstance(p, dict):
                continue
            mp = p.get('meio_pagamento', '99')
            val_c = _centavos(float(p.get('valor', 0)))
            por_grupo[_METODO_GRUPO.get(mp, 'outros')] += val_c
            total_pago += val_c
        nota_total_c = _centavos(nota.valor_total)
        if total_pago > nota_total_c:
            troco_total += total_pago - nota_total_c

    por_grupo['dinheiro'] = max(0, por_grupo['dinheiro'] - troco_total)

    return {
        'vendido': vendido,
        'vendas': qtd,
        'canceladas': canceladas,
        'ticket_medio': vendido // qtd if qtd else 0,
        'sem_nota': sem_nota,
        'por_forma': por_grupo,
    }


def _contagem(notas: List[Nota]) -> Dict[str, int]:
    com = sum(1 for n in notas if _status_tipo(n.status) == 'com_nota')
    sem = sum(1 for n in notas if _status_tipo(n.status) == 'sem_nota')
    canc = sum(1 for n in notas if n.status == 'cancelada')
    return {'todas': len(notas), 'com_nota': com, 'sem_nota': sem, 'canceladas': canc}


def _match_busca(nota: Nota, venda: Dict, q: str) -> bool:
    """Verifica se a venda bate com a busca: id, nº nota, cliente, produto, valor."""
    termo = re.sub(r'^(r\$|n[ºo°]|#|venda)\s*', '', q.strip(), flags=re.I).strip()
    if not termo:
        return True

    # Número puro: busca por nota.id e nota.numero
    if termo.isdigit():
        n = int(termo)
        if nota.id == n or nota.numero == n:
            return True

    # Valor: "79,90" ou "200"
    if re.match(r'^[\d.,]+$', termo):
        try:
            val_c = round(float(termo.replace('.', '').replace(',', '.')) * 100) if ',' in termo else int(termo) * 100
            if _centavos(nota.valor_total) == val_c:
                return True
        except (ValueError, OverflowError):
            pass

    # Texto: cliente e produtos (cada palavra deve começar uma palavra do campo)
    palavras = termo.lower().split()

    def _bate(texto: Optional[str]) -> bool:
        if not texto:
            return False
        txt_low = texto.lower()
        return all(
            any(w == txt_low[i:i+len(w)] and (i == 0 or txt_low[i-1] == ' ')
                for i in range(len(txt_low) - len(w) + 1))
            for w in palavras
        )

    cliente_obj = venda.get('cliente') or {}
    if isinstance(cliente_obj, dict) and _bate(cliente_obj.get('nome')):
        return True

    for item in (venda.get('itens') or []):
        if not isinstance(item, dict):
            continue
        if _bate(item.get('nome')) or _bate(item.get('codigo')):
            return True

    # CPF/CNPJ
    digitos = re.sub(r'\D', '', termo)
    if len(digitos) in (11, 14) and isinstance(cliente_obj, dict):
        doc = re.sub(r'\D', '', (cliente_obj.get('cpf') or cliente_obj.get('cnpj') or ''))
        if doc == digitos:
            return True

    return False


def _filtra_forma(venda: Dict, grupo: str) -> bool:
    mps = _GRUPOS.get(grupo, ())
    return any(
        p.get('meio_pagamento') in mps
        for p in (venda.get('pagamentos') or [])
        if isinstance(p, dict) and (p.get('valor') or 0) > 0
    )

router = APIRouter(prefix="/empresas/{empresa_id}/pdv", tags=["PDV"])


def _verificar_empresa(empresa_id: int, session: Session, user: Usuario) -> Empresa:
    empresa = session.get(Empresa, empresa_id)
    if not empresa or (empresa.usuario_id != user.id and not user.is_admin):
        raise HTTPException(status_code=404, detail="Empresa não encontrada.")
    if empresa.deletada_em is not None:
        raise HTTPException(status_code=410, detail="Empresa deletada.")
    if empresa.bloqueada:
        raise HTTPException(status_code=403, detail="Empresa bloqueada.")
    if not empresa.modulo_pdv:
        raise HTTPException(status_code=403, detail="Módulo PDV não liberado para esta empresa.")
    return empresa


@router.post("/vendas", response_model=NotaResponse, status_code=201)
def criar_venda_pdv(
    empresa_id: int,
    payload: ReceberVendaPayload = Body(...),
    x_terminal: Optional[str] = Header(default=None, alias="X-Terminal"),
    session: Session = Depends(get_session),
    user: Usuario = Depends(get_current_user),
):
    """Grava a venda do PDV como rascunho e devolve o `NotaResponse` pra
    o front redirecionar o operador pra /emitir?rascunho={id}&empresa_id={id}.

    V1.2 Caixa: se pdv_config.caixa_ativo=True pra essa empresa, chama
    pdv_caixa_service.vincular antes do commit:
    - caixa aberto no terminal → preenche nota.caixa_id
    - caixa fechado + venda em dinheiro → 409 CAIXA_FECHADO (front abre modal)
    - caixa fechado + venda sem dinheiro → passa com caixa_id=NULL
    Com caixa_ativo=False (default/compat V1.1): vincular é no-op.
    """
    _verificar_empresa(empresa_id, session, user)
    _verificar_pendencia_fila_fiscal(user, session)

    # Mesma regra de totalização do /integracao/receber-venda: unit é LÍQUIDO,
    # desconto é decorativo. Total = Σ(qty × unit). Ver integracao.py:424-427.
    valor_total = sum(item.quantidade * item.valor_unitario for item in payload.itens)

    nota = Nota(
        usuario_id=user.id,
        empresa_id=empresa_id,  # PDV já sabe a empresa — grava direto, pula o passo da /emitir
        status="rascunho",
        json_venda=payload.model_dump_json(),
        valor_total=valor_total,
        modelo="65",  # Default PDV = NFC-e; operador pode trocar pra 55 na /emitir
        numero_venda=payload.numero_pedido_externo,
    )

    # V1.2: detecta dinheiro no payload pra decidir trava do caixa. '01' = Dinheiro (SEFAZ tPag).
    tem_dinheiro = any(
        (p.meio_pagamento == "01") and (float(p.valor or 0) > 0)
        for p in (payload.pagamentos or [])
    )
    pdv_caixa_service.vincular(session, nota, x_terminal, tem_dinheiro)

    session.add(nota)
    session.commit()
    session.refresh(nota)
    return nota


# ---------------------------------------------------------------------------
# V1.1 — Tela Vendas
# ---------------------------------------------------------------------------

@router.get("/vendas")
def listar_vendas(
    empresa_id: int,
    de: date,
    ate: date,
    q: str = Query("", max_length=60),
    status: str = Query("todas"),   # todas | com_nota | sem_nota | canceladas
    forma: Optional[str] = None,    # pix | dinheiro | cartao | outros
    offset: int = Query(0, ge=0),
    limite: int = Query(100, ge=1, le=200),
    session: Session = Depends(get_session),
    user: Usuario = Depends(get_current_user),
):
    """Lista vendas do período com resumo e contagem por situação.

    Retorna todas as notas da empresa no período (criadas via PDV ou integração),
    ordenadas da mais recente pra mais antiga. Items e pagamentos vêm do json_venda.
    """
    _verificar_empresa(empresa_id, session, user)
    inicio, fim = _periodo_utc(de, ate)

    # Carrega todas as notas do período (sem paginação aqui — filtramos em Python)
    todas_notas = session.exec(
        select(Nota)
        .where(
            Nota.empresa_id == empresa_id,
            Nota.criado_em >= inicio,
            Nota.criado_em < fim,
        )
        .order_by(Nota.criado_em.desc())
    ).all()

    # Parseia json_venda de todas (necessário para busca por cliente/produto)
    todas_vendas = [_parse_venda(n.json_venda) for n in todas_notas]

    # Resumo é sempre do período inteiro (sem filtros de busca / forma / status)
    resumo = _resumo_periodo(list(todas_notas), todas_vendas)

    # Contagem por situação considera busca e forma, mas não status
    notas_sem_status = list(todas_notas)
    vendas_sem_status = list(todas_vendas)
    if q.strip():
        pares = [(n, v) for n, v in zip(notas_sem_status, vendas_sem_status) if _match_busca(n, v, q)]
        notas_sem_status = [p[0] for p in pares]
        vendas_sem_status = [p[1] for p in pares]
    if forma and forma in _GRUPOS:
        pares = [(n, v) for n, v in zip(notas_sem_status, vendas_sem_status) if _filtra_forma(v, forma)]
        notas_sem_status = [p[0] for p in pares]
        vendas_sem_status = [p[1] for p in pares]

    contagem = _contagem(notas_sem_status)

    # Aplica filtro de situação
    notas_fin = list(notas_sem_status)
    vendas_fin = list(vendas_sem_status)
    if status == 'com_nota':
        pares = [(n, v) for n, v in zip(notas_fin, vendas_fin) if _status_tipo(n.status) == 'com_nota']
        notas_fin, vendas_fin = [p[0] for p in pares], [p[1] for p in pares]
    elif status == 'sem_nota':
        pares = [(n, v) for n, v in zip(notas_fin, vendas_fin) if _status_tipo(n.status) == 'sem_nota']
        notas_fin, vendas_fin = [p[0] for p in pares], [p[1] for p in pares]
    elif status == 'canceladas':
        pares = [(n, v) for n, v in zip(notas_fin, vendas_fin) if n.status == 'cancelada']
        notas_fin, vendas_fin = [p[0] for p in pares], [p[1] for p in pares]

    # Paginação
    page = notas_fin[offset: offset + limite]
    vendas_page = vendas_fin[offset: offset + limite]

    has_more = (offset + limite) < len(notas_fin)
    proxima = {'offset': offset + limite} if has_more else None

    return {
        'resumo': resumo,
        'contagem': contagem,
        'vendas': [_linha_venda(n, v) for n, v in zip(page, vendas_page)],
        'proxima': proxima,
    }


@router.get("/vendas/{nota_id}")
def detalhe_venda(
    empresa_id: int,
    nota_id: int,
    session: Session = Depends(get_session),
    user: Usuario = Depends(get_current_user),
):
    """Detalhe completo de uma venda: itens, pagamentos, troco e histórico."""
    _verificar_empresa(empresa_id, session, user)

    nota = session.exec(
        select(Nota).where(Nota.id == nota_id, Nota.empresa_id == empresa_id)
    ).first()
    if not nota:
        raise HTTPException(404, "Venda não encontrada.")

    empresa = session.get(Empresa, empresa_id)
    operador = session.exec(select(Usuario).where(Usuario.id == nota.usuario_id)).first()
    venda = _parse_venda(nota.json_venda)

    itens_raw = venda.get('itens') or []
    pags_raw = venda.get('pagamentos') or []

    itens = [
        {
            'seq': idx + 1,
            'codigo': i.get('codigo') or '',
            'nome': i.get('nome') or '',
            'quantidade': float(i.get('quantidade', 1)),
            'preco': _centavos(float(i.get('valor_unitario', 0))),
            'preco_tabela': _centavos(float(i.get('valor_unitario', 0))),
        }
        for idx, i in enumerate(itens_raw)
        if isinstance(i, dict)
    ]

    total_pago_c = sum(_centavos(float(p.get('valor', 0))) for p in pags_raw if isinstance(p, dict))
    nota_total_c = _centavos(nota.valor_total)
    troco_c = max(0, total_pago_c - nota_total_c)

    pagamentos = [
        {
            'forma': _METODO_DISPLAY.get(p.get('meio_pagamento', '99'), p.get('meio_pagamento', '')),
            'valor': _centavos(float(p.get('valor', 0))),
            'parcelas': int(p.get('parcelas', 1) or 1),
        }
        for p in pags_raw
        if isinstance(p, dict) and float(p.get('valor', 0)) > 0
    ]

    nota_obj = None
    if nota.status == 'autorizada' and nota.numero:
        modelo = 'NFC-e' if nota.modelo == '65' else 'NF-e'
        nota_obj = {'modelo': modelo, 'numero': nota.numero, 'id': nota.id}

    cliente_obj = venda.get('cliente') or {}
    cliente_nome = (cliente_obj.get('nome') or '') if isinstance(cliente_obj, dict) else ''
    if cliente_nome.lower() in ('consumidor', 'consumidor final', ''):
        cliente_nome = None

    historico = [{'em': nota.criado_em.isoformat() + 'Z', 'texto': f'Venda finalizada · {operador.nome if operador else "operador"}'}]
    if nota.status == 'autorizada' and nota.numero:
        modelo = 'NFC-e' if nota.modelo == '65' else 'NF-e'
        historico.append({'em': nota.atualizado_em.isoformat() + 'Z', 'texto': f'{modelo} nº {nota.numero} autorizada'})
    elif nota.status == 'cancelada':
        historico.append({'em': nota.atualizado_em.isoformat() + 'Z', 'texto': 'Nota cancelada'})

    desconto_c = _centavos(float(venda.get('desconto', 0) or 0))

    loja_nome = (empresa.nome_fantasia or empresa.razao_social) if empresa else ''
    loja_end = _endereco_empresa(empresa) if empresa else ''
    loja_cnpj = empresa.cnpj if empresa else ''

    return {
        'loja': {'nome': loja_nome, 'endereco': loja_end, 'cnpj': loja_cnpj},
        'numero': nota.id,
        'feita_em': nota.criado_em.isoformat() + 'Z',
        'cliente': cliente_nome,
        'operador': operador.nome if operador else None,
        'subtotal': nota_total_c,
        'desconto': desconto_c,
        'total': nota_total_c,
        'troco': troco_c,
        'nota': nota_obj,
        'cancelada_em': nota.atualizado_em.isoformat() + 'Z' if nota.status == 'cancelada' else None,
        'vias_impressas': nota.impressoes_comprovante,
        'itens': itens,
        'pagamentos': pagamentos,
        'historico': historico,
    }


@router.post("/vendas/{nota_id}/comprovante")
def imprimir_comprovante(
    empresa_id: int,
    nota_id: int,
    session: Session = Depends(get_session),
    user: Usuario = Depends(get_current_user),
):
    """Registra a impressão do comprovante não-fiscal e devolve os dados para imprimir.

    1ª impressão = 1ª via (sem marca), 2ª em diante = Nª VIA.
    """
    _verificar_empresa(empresa_id, session, user)

    nota = session.exec(
        select(Nota).where(Nota.id == nota_id, Nota.empresa_id == empresa_id)
    ).first()
    if not nota:
        raise HTTPException(404, "Venda não encontrada.")
    if nota.status == 'cancelada':
        raise HTTPException(409, "Venda cancelada: o comprovante não pode ser impresso.")

    nota.impressoes_comprovante = (nota.impressoes_comprovante or 0) + 1
    via = nota.impressoes_comprovante
    session.add(nota)
    session.commit()
    session.refresh(nota)

    detalhe = detalhe_venda(empresa_id, nota_id, session, user)
    return {'via': via, 'comprovante': detalhe}
