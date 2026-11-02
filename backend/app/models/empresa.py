from sqlmodel import SQLModel, Field
from typing import Optional
from datetime import datetime

class Empresa(SQLModel, table=True):
    __tablename__ = "empresas"
    
    id: Optional[int] = Field(default=None, primary_key=True)
    usuario_id: int = Field(foreign_key="usuarios.id", index=True)
    razao_social: str
    nome_fantasia: str
    cnpj: str = Field(unique=True, index=True)
    inscricao_estadual: Optional[str] = None
    
    # Endereço
    cep: Optional[str] = None
    logradouro: Optional[str] = None
    numero: Optional[str] = None
    bairro: Optional[str] = None
    cidade: Optional[str] = None
    codigo_municipio: Optional[str] = None  # Código IBGE (7 dígitos) — exigido pela ACBr API
    uf: Optional[str] = None
    
    # Contato
    contato_telefone: Optional[str] = None
    contato_email: Optional[str] = None
    
    # Fiscal
    regime_tributario: str = Field(default="Simples Nacional")
    csc_id: Optional[str] = None
    csc_token: Optional[str] = None  # Guardado criptografado

    # Série ativa por modelo. Cliente pode trocar (ex: abandonar série 1 com buracos
    # e recomeçar em série 2 do zero). Numeração `nNF` é MAX+1 dentro de (empresa,
    # modelo, série) — ao trocar de série, o contador reinicia naturalmente.
    serie_nfe: int = Field(default=1)   # modelo 55
    serie_nfce: int = Field(default=1)  # modelo 65

    # Número inicial da série para clientes que migraram de outro ERP e já têm
    # numeração autorizada na SEFAZ. Aplicado só quando ainda não há nota emitida
    # pela série ativa (senão vira MAX+1 normal). NULL = começa em 1.
    proximo_nnf_inicial_nfe: Optional[int] = Field(default=None)
    proximo_nnf_inicial_nfce: Optional[int] = Field(default=None)
    
    # Certificado Digital A1
    certificado_base64: Optional[str] = None
    certificado_senha: Optional[str] = None
    certificado_vencimento: Optional[datetime] = None
    certificado_emissor: Optional[str] = None
    certificado_sujeito: Optional[str] = None
    
    # Integração ACBr API
    acbr_sincronizado: bool = Field(default=False)
    acbr_ultimo_status: Optional[str] = None

    # Master admin — bloqueada trava novas emissões (mantém histórico); deletada_em
    # é soft-delete (some da lista do dono, mas notas ficam por 5 anos).
    bloqueada: bool = Field(default=False)
    deletada_em: Optional[datetime] = Field(default=None, index=True)

    # Metadado livre (só o admin usa): código do cliente no InnoSystem ou outro ERP,
    # pra facilitar o cross-reference. Nenhuma lógica de negócio depende dele.
    codigo_cliente_innosystem: Optional[str] = Field(default=None)

    # Dados do contador — Central de Documentos v3 (2026-09-28).
    # Modal "Dados do contador" (V3.6) grava aqui. Botão "Enviar ao contador"
    # e o cron mensal usam esses campos pra montar o email.
    nome_contador: Optional[str] = Field(default=None)
    email_contador: Optional[str] = Field(default=None)
    email_cc_contador: Optional[str] = Field(default=None)  # cópia opcional (ex: dono)
    # Dia do mês em que o cron dispara o envio. Limitado a 1..28 pra sobreviver a
    # fevereiro. NULL = envio automático desligado.
    dia_envio_contador: Optional[int] = Field(default=None)
    envio_automatico_contador: bool = Field(default=False)
    # Templates com placeholders {contador}, {empresa}, {periodo}. NULL = default do backend.
    assunto_email_contador: Optional[str] = Field(default=None)
    mensagem_email_contador: Optional[str] = Field(default=None)

    # Liga/desliga por modelo (NT 10 do mockup). Default True pra retrocompat
    # com empresas já cadastradas antes dessa versão. Quando desligado:
    # - sincronizar-acbr pula o configurar_* daquele modelo
    # - rotas de emissão rejeitam 400 "modelo não está ativo"
    # - frontend não cobra CSC quando NFC-e off
    emite_nfe: bool = Field(default=True)
    emite_nfce: bool = Field(default=True)

    # Liberação de módulos por empresa (controlado pelo Master Admin).
    # Default True pra retrocompat — empresas antigas continuam com tudo liberado.
    # Quando desligado:
    # - rotas /empresas/{id}/clientes|produtos|pdv devolvem 403
    # - frontend esconde o item no menu se NENHUMA empresa do usuário tem o módulo
    modulo_clientes: bool = Field(default=True)
    modulo_produtos: bool = Field(default=True)
    modulo_pdv: bool = Field(default=True)

    # Logomarca (NT 8 do mockup). Arquivo em disco em
    # storage/logos/{empresa_id}/{original,a4,cupom}.png.
    # logo_versao é incrementado a cada upload e usado como cache-buster
    # no front (?v=N). 0 significa "sem logo".
    logo_versao: int = Field(default=0)
    logo_atualizado_em: Optional[datetime] = Field(default=None)

    criado_em: datetime = Field(default_factory=datetime.utcnow)

