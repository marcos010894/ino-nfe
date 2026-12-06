# InnoFiscal — Backend (arquitetura interna)

Doc pra dev que vai dar manutenção no código. Terse, foco em "o que cada função faz + quem chama quem". Se você precisa saber "por quê" alguma decisão foi tomada, olhe a team memory em `.openclaude/projects/.../memory/team/`.

Cross-ref: doc frontend em [`./frontend.md`](./frontend.md).

## Stack

- FastAPI + SQLModel + Python 3.9 (Pinned; `X | Y` syntax quebra imports)
- MySQL Hostinger compartilhado (dev + prod-piloto); `pool_pre_ping=True` + `pool_recycle=1800` pra evitar cold-start 500
- ACBr API (gateway SEFAZ terceirizado) via Keycloak OAuth client_credentials
- APScheduler in-process pro cron do envio contador
- SMTP Hostinger porta 465 SSL
- Deploy: VPS Hostinger (Docker Compose prod+hml) — Fly.io é legado
- `sqlmodel==0.0.22` + `sqlalchemy<2.1` pinados (versão nova quebra INSERT com datetime naive)

## Layout de pastas

```
backend/app/
├── main.py            bootstrap FastAPI + middlewares + startup/shutdown + SPA static
├── api/               8 routers (auth, empresas, regras_fiscais, notas,
│                      integracao, admin, dashboard, contador)
├── services/          8 serviços de domínio (acbr_api, certificado_service,
│                      email_service, envio_contador, exportador_notas,
│                      scheduler, seed_company, xml_parser) + test_*.py CLI
├── models/            7 models SQLModel (empresa, usuario, nota, regra_fiscal,
│                      certificado, envio_contador_log, database)
├── core/              settings, security (JWT + password hash), crypto (Fernet)
└── schemas/           DTOs pydantic soltos (poucos)
```

## Fluxo alto nível

```
Cliente (browser/InnoSystem)
       │
       ▼
   nginx (VPS)  ── SPA fallback pra rotas React que colidem com API
       │
       ▼
   FastAPI (main.py)
       │
       ├── CORS + SpaHtmlFallbackMiddleware
       │
       ▼
   Router (auth via JWT ou X-API-Key)
       │
       ▼
   Handler ──► Model (SQLModel/MySQL)
             └► Service ──► ACBr API (SEFAZ)
                        └► SMTP Hostinger (contador)
```

## main.py

- FastAPI app `title="InnoNFe API" version="1.0.0"`
- Middlewares (ordem de registro):
  1. `CORSMiddleware` (allow_origins=["*"], allow_credentials=False, all methods/headers)
  2. `SpaHtmlFallbackMiddleware` (só se `frontend_dist/` existe) — devolve `index.html` quando GET recebe 401/403/404 e `Accept` inclui `text/html`, ignorando `/assets`, `/health`, `/docs`, `/openapi`. Fixa colisão SPA vs API em rotas tipo `/admin/empresas` no F5.
- Routers incluídos: `auth`, `empresas`, `regras_fiscais`, `notas`, `integracao`, `admin`, `dashboard`, `contador`
- Startup (`on_startup`): `init_db()` (SQLModel `create_all`) + `iniciar_scheduler()` (no-op se `ENVIO_CONTADOR_CRON_ATIVO=false`)
- Shutdown (`on_shutdown`): `parar_scheduler()`
- Endpoint direto: `GET /health` → `{"status":"ok"}`
- Static SPA: monta `/assets` de `frontend_dist/assets` + catch-all `GET /{full_path:path}` que serve arquivo ou cai em `index.html`
- Import side-effect: `app.models.envio_contador_log` (garante tabela em `create_all` de fresh DB)

## Models

### Empresa — models/empresa.py
- Tabela: `empresas`
- Campos principais:
  - `id: int` PK
  - `usuario_id: int` FK `usuarios.id` (indexed) — dono
  - `razao_social/nome_fantasia: str`
  - `cnpj: str` UNIQUE indexed
  - `inscricao_estadual: Optional[str]`
  - Endereço: `cep, logradouro, numero, bairro, cidade, uf, codigo_municipio` (IBGE 7 dígitos, exigido pela ACBr)
  - Contato: `contato_telefone, contato_email`
  - Fiscal: `regime_tributario` (default "Simples Nacional"), `csc_id`, `csc_token` (Fernet-cifrado)
  - Numeração: `serie_nfe/serie_nfce: int=1`, `proximo_nnf_inicial_nfe/nfce: Optional[int]` (força uma vez, consumido e zerado no /emitir)
  - Certificado A1: `certificado_base64: Optional[str]` (LONGTEXT em MySQL), `certificado_senha` (encrypt_data), `certificado_vencimento, certificado_emissor, certificado_sujeito`
  - ACBr sync: `acbr_sincronizado: bool`, `acbr_ultimo_status: Optional[str]`
  - Admin: `bloqueada: bool=False`, `deletada_em: Optional[datetime]` (soft-delete indexed)
  - Cross-ref: `codigo_cliente_innosystem: Optional[str]`
  - Contador (v3): `nome_contador, email_contador, email_cc_contador, dia_envio_contador (1..28), envio_automatico_contador: bool, assunto_email_contador, mensagem_email_contador`
  - `criado_em: datetime` (default_factory=`datetime.utcnow`)
- Relacionamentos: FK `usuario_id → usuarios.id`

### Usuario — models/usuario.py
- Tabela: `usuarios`
- Campos: `id`, `nome`, `email` (unique/indexed), `senha_hash`, `cpf: str=""`, `telefone: str=""`, `ativo: bool=True`, `is_admin: bool=False`, `token_integracao: Optional[str]` (unique/indexed — X-API-Key), `criado_em`
- Bootstrap admin: `UPDATE usuarios SET is_admin=1 WHERE email='...'` manual

### Nota — models/nota.py
- Tabela: `notas`
- Campos: `id`, `usuario_id` FK indexed (default=1), `empresa_id: Optional[int]` FK indexed, `modelo: str="65"` ("55" NF-e / "65" NFC-e), `status: str="rascunho"` (rascunho, processando, autorizada, rejeitada, cancelada, denegada, pendente_consulta, inutilizada), `chave_acesso (44)`, `acbr_id (64, indexed)` (`nfc_xxx`/`nfe_xxx`), `numero: int`, `serie: int`, `numero_venda: Optional[str] (64, indexed)` = `numero_pedido_externo` do InnoSystem, `valor_total: float`
- JSONs: `json_venda: str="{}"`, `payload_enviado: Optional[str]`, `resposta_integradora: Optional[str]`
- URLs: `xml_url, pdf_url`
- Devolução (finNFe=4): `finalidade: Optional[int]`, `nota_referenciada_chave (44)`, `nota_referenciada_id`, `natureza_operacao (120)`
- Timestamps: `criado_em, atualizado_em, notificado_em: Optional[datetime]` indexed (cursor piggyback `com_mudancas=true`)

### RegraFiscal — models/regra_fiscal.py
- Tabela: `regras_fiscais`
- Campos: `id`, `empresa_id` FK indexed, `nome`
- Base: `cfop (4)`, `ncm_padrao (8)`, `cest (7)`, `cbenef (10)`
- ICMS/Simples: `origem_icms (1)`, `cst_csosn (4)`, `icms_aliquota`, `mod_bc`, `p_red_bc`, `mot_des_icms`, `v_icms_deson`
- ICMS-ST: `mod_bc_st, p_mva_st, p_red_bc_st, p_icms_st`
- FCP: `p_fcp, p_fcp_st`
- DIFAL EC 87/2015: `p_icms_uf_dest, p_icms_interpart, p_fcp_uf_dest`
- IPI: `ipi_cst, ipi_aliquota, ipi_cenq`
- II: `ii_aliquota`
- PIS/COFINS (legado): `pis_cst, pis_aliquota, cofins_cst, cofins_aliquota`
- Reforma Tributária CBS: `cbs_cst (3), cbs_cclass_trib (6), cbs_aliquota`
- Reforma IBS: `ibs_uf_aliquota, ibs_mun_aliquota`
- Reforma IS: `is_cst (3), is_aliquota`
- Flags: `regime_monofasico, credito_presumido, diferimento` (bool)
- Meta: `padrao: bool`, `criado_em`

### Certificado — models/certificado.py
- Tabela: `certificados`
- Campos: `id`, `empresa_id` FK indexed, `arquivo_path`, `senha_criptografada`, `validade`, `criado_em`
- **Status: dead-ish** — o cert real vai em `empresas.certificado_base64` + `certificado_senha`; esta tabela existe mas os fluxos de upload/sync não escrevem nela.

### EnvioContadorLog — models/envio_contador_log.py
- Tabela: `envio_contador_log`
- Campos: `id`, `empresa_id` FK indexed, `periodo_ref: str (7)` "YYYY-MM" indexed, `enviado_em`, `destinatarios: str` (CSV), `qtd_notas: int=0`, `ok: bool=True`, `erro: Optional[str]`, `disparado_por: Optional[str]` ("manual"|"cron")
- Idempotência do cron: `_ja_enviou_periodo()` filtra por `(empresa_id, periodo_ref, ok=True)`

### `database.py`
- `engine = create_engine(settings.database_url, pool_pre_ping=True, pool_recycle=1800)` — evita cold-start 500 no MySQL Hostinger
- `init_db()` = `SQLModel.metadata.create_all(engine)`
- `get_session()` — gerador FastAPI dep

## Routers

### /auth — api/auth.py
Auth: — (rotas abertas + deps `get_current_user`, `get_current_admin`)

| Método | Path | Função | O que faz |
|---|---|---|---|
| POST | /auth/register | `register` | Cria Usuario com senha hasheada; 400 se email duplicado |
| POST | /auth/login | `login` | Verify senha + retorna JWT `access_token` |
| GET | /auth/me | `get_me` | Retorna Usuario logado; gera `token_integracao` lazy se ausente |

Funções auxiliares:
- `get_current_user(token, session)` — decode JWT HS256, resolve `sub` (email)
- `get_current_admin(user)` — depende de `get_current_user`; 403 se `not is_admin`

### /empresas — api/empresas.py
Auth: JWT via `get_current_user`. Admin (is_admin=True) enxerga TODAS empresas (necessário pro botão "Acessar emissor")

| Método | Path | Função | O que faz |
|---|---|---|---|
| GET | /empresas/acbr/status | `testar_conexao_acbr` | Handshake real ACBr OAuth+ping /empresas; 502 em falha |
| GET | /empresas/ | `listar_empresas` | Lista empresas do dono (admin vê todas), oculta `deletada_em` |
| POST | /empresas/ | `criar_empresa` | Cria empresa + regra fiscal padrão + sincroniza ACBr |
| PUT | /empresas/{id} | `atualizar_empresa` | Patch empresa; re-sincroniza ACBr |
| DELETE | /empresas/{id} | `deletar_empresa` | Soft-delete (seta `deletada_em`) |
| POST | /empresas/{id}/certificado | `upload_certificado` | Upload .pfx + senha, parseia cert, envia pra ACBr, configura NFC-e (se CSC) + NF-e; 400 loud se ACBr rejeitar |
| POST | /empresas/{id}/sincronizar-acbr | `sincronizar_acbr` | Força sync cadastral + cert + config NFC-e + config NF-e; `raise 400` com erros se algo falhar |

Funções auxiliares:
- `_extrair_msg_erro_acbr(res)` — parseia error/erro/motivo/raw/status_code de resposta ACBr
- `format_empresa_response(empresa)` — adiciona `has_csc_token`/`has_certificado`
- `_criar_regra_fiscal_padrao(empresa_id, session)` — seed com `cbs_cclass_trib='000000'` (**BUG conhecido**: causa cStat 1023 na 1ª emissão; admin.py já usa '000001')

Chama services: `acbr_api.testar_conexao/sincronizar_empresa_acbr/enviar_certificado_acbr/configurar_nfce_empresa/configurar_nfe_empresa`, `certificado_service.save_certificado_file/parse_certificado`, `core.crypto.encrypt_data/decrypt_data`

### /admin — api/admin.py
Auth: JWT + `is_admin=1` (`get_current_admin`)

| Método | Path | Função | O que faz |
|---|---|---|---|
| GET | /admin/empresas | `listar_empresas_admin` | Lista TODAS empresas (`?incluir_deletadas`), agrega notas/valor do mês, dados do dono |
| PATCH | /admin/empresas/{id}/bloquear | `bloquear_empresa` | Flip flag `bloqueada` (trava novas emissões) |
| DELETE | /admin/empresas/{id} | `deletar_empresa_admin` | Soft-delete idempotente |
| POST | /admin/empresas/{id}/restaurar | `restaurar_empresa` | Zera `deletada_em` |
| GET | /admin/empresas/{id} | `detalhe_empresa_admin` | Detalhe completo + dono com token integração |
| POST | /admin/empresas | `criar_empresa_admin` | Cria Empresa + Usuario dono (senha ≥6) + regra fiscal + sync ACBr |
| PUT | /admin/empresas/{id} | `atualizar_empresa_admin` | Patch empresa; reatribuir dono via email; troca de senha opcional; re-sync ACBr |
| POST | /admin/empresas/{id}/impersonate | `impersonate_dono` | Devolve `sso_url` com JWT 15min (`origin=admin_impersonate`, `impersonated_by=<admin.email>`) |
| GET | /admin/metricas | `metricas_globais` | Cards dashboard: contadores de empresas/usuarios, breakdown NF-e/NFC-e/devolução, valor mês, top 5 |

Funções auxiliares:
- `_inicio_do_mes(agora=None)` — retorna `datetime` **timezone-aware UTC** (necessário SQLModel 0.0.22+)
- `_garantir_token_integracao(usuario, session)` — gera `token_urlsafe(32)` lazy
- `_montar_detalhe(empresa, dono)` — serializa detalhe completo com token
- `_criar_regra_fiscal_padrao_local(empresa_id, session)` — inline, usa `cbs_cclass_trib='000001'` (correto)

Chama services: `acbr_api.sincronizar_empresa_acbr`; `core.security.create_access_token/get_password_hash`; `core.crypto.encrypt_data`

### /dashboard — api/dashboard.py
Auth: JWT (`get_current_user`)

| Método | Path | Função | O que faz |
|---|---|---|---|
| GET | /dashboard/resumo | `dashboard_resumo` | Cards+gráficos Home: notas_mes (delta%), volume_mes (delta%), empresas_ativas, rejeicoes_mes, faturamento_diario (7d), status_hoje (donut), historico_6meses (barras), ticket_medio_semanas (4). Admin=escopo global; dono=`usuario_id` |

Funções auxiliares: `_inicio_do_dia`, `_inicio_do_mes`, `_delta_pct(atual, anterior)` (None se anterior≤0)

### /empresas/{empresa_id}/regras — api/regras_fiscais.py
Auth: JWT + `_verificar_empresa` (dono ou admin; 410 deletada; 403 bloqueada)

| Método | Path | Função | O que faz |
|---|---|---|---|
| GET | /empresas/{id}/regras/ | `listar_regras` | Lista regras da empresa |
| POST | /empresas/{id}/regras/ | `criar_regra` | Cria regra; se `padrao=True` desmarca outras |
| PUT | /empresas/{id}/regras/{regra_id} | `atualizar_regra` | Patch regra + ajusta padrão |
| DELETE | /empresas/{id}/regras/{regra_id} | `deletar_regra` | Hard delete |

Funções auxiliares: `_ajustar_regra_padrao(empresa_id, regra_id_padrao, session)` — mutex de padrão

### /empresas/{empresa_id}/notas — api/notas.py
Auth: JWT + `_verificar_empresa` (dono/admin; 410 deletada; 403 bloqueada)

| Método | Path | Função | O que faz |
|---|---|---|---|
| GET | /empresas/{id}/notas/ | `listar_notas` | Lista notas com filtros `data_inicio/data_fim/status` |
| GET | /empresas/{id}/notas/proximo-numero | `obter_proximo_numero` | Preview do próximo nNF (prioridade: inicial_forcado > MAX+1 > 1); retorna `fonte` |
| POST | /empresas/{id}/notas/ | `criar_e_transmitir_nota` | Emite NF-e/NFC-e: reserva nNF (numero_override > inicial_forcado > MAX+1 > 1), monta payload, transmite, trata autorizada/rejeitada/denegada/pendente_consulta |
| POST | /empresas/{id}/notas/{id}/reenviar | `reenviar_nota_rejeitada` | Reenvia rejeitada REUSANDO mesmo nNF/serie; aceita override de destinatário |
| POST | /empresas/{id}/notas/devolucao/preview | `preview_devolucao_upload` | Upload XML → parse → preview |
| GET | /empresas/{id}/notas/devolucao/preview-chave | `preview_devolucao_por_chave` | Baixa XML da ACBr por chave + parse |
| POST | /empresas/{id}/notas/devolucao | `emitir_devolucao` | NF-e mod 55 finNFe=4 + NFref |
| POST | /empresas/{id}/notas/{id}/cancelar | `cancelar_nota` | Cancela na SEFAZ (justificativa ≥15 chars) |
| POST | /empresas/{id}/notas/{id}/inutilizar | `inutilizar_nota_individual` | Inutiliza nNF de UMA nota rejeitada/pendente (gêmea JWT do /integracao/inutilizar/{id}) |
| POST | /empresas/{id}/notas/inutilizacoes | `inutilizar_faixa` | Inutiliza faixa (max 999/lote) |
| POST | /empresas/{id}/notas/inutilizacoes/auto | `inutilizar_gap_ultima_emissao` | Fecha gap entre penúltima e última autorizada |
| GET | /empresas/{id}/notas/{id}/reprocessar-preview | `preview_reprocessar` | Preview {numero, serie, modelo, origem} pro modal |
| PUT | /empresas/{id}/notas/{id}/reprocessar | `reprocessar_nota` | Retransmite rejeitada com novo nNF (MAX+1); NÃO reusa o anterior |
| GET | /empresas/{id}/notas/exportar-preview | `preview_exportar_lote` | Prévia ZIP (sem baixar da ACBr) |
| GET | /empresas/{id}/notas/exportar | `exportar_notas_lote` | Baixa ZIP com XMLs/PDFs + RELATORIO.pdf |
| GET | /empresas/{id}/notas/{id}/xml | `obter_xml_nota` | Proxy XML via ACBr |
| GET | /empresas/{id}/notas/{id}/pdf | `obter_pdf_nota` | Proxy DANFE via ACBr |
| POST | /empresas/{id}/notas/{id}/consultar-status | `consultar_status_nota` | Consulta ACBr por `acbr_id` (fallback `payload.referencia`, depois `chave_acesso`) |

Funções auxiliares:
- `_verificar_empresa` (410 deletada, 403 bloqueada)
- `_aplicar_destinatario_reenvio(venda_data, destinatario)` — sobrescreve cliente/endereco preservando não-informados
- `_parse_data_range(data_inicio, data_fim)` — YYYY-MM-DD → tupla datetime (fallback: 1º dia mês / agora)
- `_filtrar_notas_periodo(session, empresa_id, status, modelo, inicio, fim)` — filtro em memória pra evitar divergência SQLite/MySQL

Chama services: `acbr_api.montar_payload_nfce/montar_payload_devolucao/transmitir_nfe/transmitir_nfce/cancelar_nfce/inutilizar_faixa/baixar_xml/baixar_pdf/consultar_status_nfe`, `xml_parser.parse_nfe_xml`, `exportador_notas.resumir/preparar_lote`

Importa de `integracao`: `_eh_denegacao`, `_eh_timeout_acbr` (compartilhados)

### /integracao — api/integracao.py
Auth: dupla — **`get_user_by_api_key`** (header X-API-Key = `usuario.token_integracao`, 401/403) para rotas de integração externa; **`get_current_user`** (JWT) para rotas de rascunhos usadas pelo próprio frontend

Constantes: `SSO_JWT_TTL_MINUTES=15`, `CSTAT_DENEGACAO={"110","301","302"}`, `STATUS_BLOQUEIA_FILA={"rejeitada","pendente_consulta"}`

| Método | Path | Função | O que faz |
|---|---|---|---|
| POST | /integracao/receber-venda | `receber_venda_externa` | InnoSystem cria rascunho NFC-e; **guarda master** (403 se nenhuma empresa ativa) + trava fila 422 PENDENCIA_NOTA_ANTERIOR |
| POST | /integracao/reenviar/{id} | `reenviar_nota_via_integracao` | Reenvia rejeitada reusando nNF/serie; substitui `json_venda` |
| POST | /integracao/notas/{id}/consultar | `consultar_nota_integracao` | Consulta SEFAZ pra destravar pendente_consulta/processando; atualiza `acbr_id` real se resolvido via busca |
| POST | /integracao/inutilizar/{id} | `inutilizar_nota_integracao` | Inutiliza UMA nota rejeitada/pendente (min15 chars) |
| GET | /integracao/rascunhos | `listar_rascunhos` | (JWT) rascunhos do usuário |
| GET | /integracao/rascunhos/{id} | `obter_rascunho` | (JWT) |
| PATCH | /integracao/rascunhos/{id}/endereco | `atualizar_endereco_rascunho` | (JWT) sobrescreve `cliente.endereco` no json_venda; 409 se não é rascunho |
| DELETE | /integracao/rascunhos/{id} | `excluir_rascunho` | (JWT) 204; 409 se não é rascunho |
| GET | /integracao/notas | `listar_notas_integracao` | Filtros ids/status/modelo/empresa_id; `?com_mudancas=true` retorna `{notas, mudancas_recentes}` com piggyback de canceladas pós-autorizadas (cursor `notificado_em`) |
| GET | /integracao/notas/{id} | `obter_nota_integracao` | Detalhe com json_venda + resposta bruta |
| GET | /integracao/notas/{id}/xml | `baixar_xml_integracao` | Proxy XML (X-API-Key) |
| GET | /integracao/notas/{id}/pdf | `baixar_pdf_integracao` | Proxy DANFE (X-API-Key) |
| POST | /integracao/sessao | `criar_sessao_sso` | Troca X-API-Key por JWT 15min (`origin=integracao`); retorna `redirect_url=/sso?token=...[&rascunho=]` |

Funções auxiliares:
- `_eh_denegacao(cstat)` — cStat ∈ {110,301,302}
- `_eh_timeout_acbr(resposta)` — resposta com chave `erro` = envio incerto (marca pendente_consulta)
- `_verificar_pendencia_fila_fiscal(usuario, session)` — HTTP 422 `PENDENCIA_NOTA_ANTERIOR`
- `_parse_json_safe(raw)`, `_extrair_rejeicao(resposta_json)` (aut.motivo_status/codigo_status/error.message)
- `_urls_integracao(nota)`, `_nota_para_response(nota, incluir_detalhe=False)` (**string nunca null** — .NET quebrava com NRE)
- `_extrair_motivo_cancelamento(nota)` — do bloco `cancelamento.xJust/justificativa`
- `_mudanca_para_response(nota)`, `_resolver_modelo_para_consulta(nota)`, `_resolver_modelo_e_id_acbr(nota)` (prefixo `nfc_`/`nfe_` vence), `_carregar_nota_do_usuario(nota_id, usuario, session)`

Chama services: `acbr_api.montar_payload_nfce/transmitir_nfe/transmitir_nfce/consultar_documento/inutilizar_faixa/baixar_xml/baixar_pdf`; `core.security.create_access_token`

### /empresas/{empresa_id} (Central v3) — api/contador.py
Auth: JWT + `_verificar_empresa` (admin enxerga tudo; 410 deletada)

| Método | Path | Função | O que faz |
|---|---|---|---|
| GET | /empresas/{id}/contador | `obter_config_contador` | Retorna config + `smtp_configurado: bool` |
| PUT | /empresas/{id}/contador | `atualizar_config_contador` | Patch; recusa 400 ao ativar automático sem email/dia/SMTP |
| POST | /empresas/{id}/contador/enviar | `enviar_contador_manual` | Dispara envio agora com override assunto/mensagem; 400/422/503/502 conforme erro |
| GET | /empresas/{id}/contador/log | `listar_log_envios` | Últimos 12 envios (limit 1..60) |
| GET | /empresas/{id}/alertas | `obter_alertas` | Feed banner Central v3: `rejeitada`, `aguardando` (pendente_consulta/processando), `cert_vencendo` (≤30d warn / ≤7d erro / vencido) |

Funções auxiliares: `_verificar_empresa`, `_serializar_config(empresa)`, `_parse_data(s, fim=False)` (YYYY-MM-DD → datetime com 23:59:59 se `fim`)

Chama services: `envio_contador.enviar_para_contador` (levanta `ContadorNaoConfiguradoError`, `SemNotasNoPeriodoError`, `SmtpNaoConfiguradoError`)

## Services

### acbr_api.py — gateway ACBr
Cache global: `_TOKEN_CACHE: Dict[(client_id, env), (token, expires_at)]` + `asyncio.Lock` (Keycloak dá 429 sem cache)

Classe `ACBrAPIService`:
- `__init__` — pega `client_id/secret/env` de settings; `base_url = hom.acbr.api.br` ou `prod.acbr.api.br`; `auth_url` fixo Keycloak; `OAUTH_SCOPES = "empresa nfce nfe cnpj cep conta"` (sem isso o JWT sai sem scope)
- `_get_access_token() -> str` — client_credentials + cache 30s antes de expirar
- `testar_conexao() -> (bool, dict)` — OAuth + GET /empresas ping
- `sincronizar_empresa_acbr(empresa) -> (bool, dict)` — POST /empresas (fallback PUT /empresas/{cnpj} se 409); **raise ValueError se `codigo_municipio` ausente** (evita fallback silencioso SP → cStat 271)
- `configurar_nfce_empresa(empresa) -> (bool, dict)` — PUT /empresas/{cnpj}/nfce `{ambiente, sefaz:{id_csc:int, csc}}`; decripta csc_token via `decrypt_data`
- `configurar_nfe_empresa(empresa) -> (bool, dict)` — PUT /empresas/{cnpj}/nfe `{ambiente, CRT}`; CRT case-insensitive (1=SN default, 2=SN excesso, 3=Normal/Lucro, 4=MEI)
- `enviar_certificado_acbr(empresa, base64, senha) -> (bool, dict)` — PUT /empresas/{cnpj}/certificado
- `_resolver_icms(regra, valor_item) -> dict` — CST/CSOSN → ICMSSN101/102/201/202/500/900 ou ICMS00/10/20/30/40/51/60/70/90
- `_resolver_pis(cst, aliquota, valor) -> dict` — PISAliq/PISQtde/PISNT/PISOutr
- `_resolver_cofins(cst, aliquota, valor) -> dict` — mesma família
- `_resolver_ipi(regra, valor) -> Optional[dict]` — IPITrib ou IPINT
- `_resolver_ii(regra, valor) -> Optional[dict]`
- `_resolver_ibs_cbs(regra, valor) -> Optional[dict]` — wrapper CST + cClassTrib + gIBSCBS{vBC, gIBSUF, gIBSMun, vIBS, gCBS[, gIBSCBSMono/CredPres/Dif]}; **omite bloco se todos 4 zerados** (workaround "sem Reforma")
- `_resolver_is(regra, valor) -> Optional[dict]` — Imposto Seletivo
- `_montar_pag(det_pag, soma_v_pag, v_nf) -> dict` — bloco `pag` com `vTroco` auto (evita cStat 623)
- `montar_payload_nfce(empresa, regra, venda, modelo=65, numero=None, serie=1) -> dict` — payload completo NF-e/NFC-e; **contrato**: `valor_unitario` LÍQUIDO, `desconto` topo DECORATIVO (não subtrai); rateia `vDesc` proporcional ao vProd; `cNF` random 8 dígitos; `tpAmb` 2/1 conforme env; card `tpIntegra=2` pra tPag 03/04/17; monta enderDest obrigatório em NF-e 55; `infAdic.infCpl` com texto LC 123/2006 se CRT=1 + PEDIDO se `numero_pedido_externo`
- `_montar_transp(dados_transporte) -> dict` — grupo transp/transporta/veicTransp/vol pra devolução
- `_icms_devolucao(cst_csosn, aliquota, valor) -> dict` — versão simplificada pra devolução
- `montar_payload_devolucao(empresa, dados, numero, serie=1) -> dict` — NF-e mod 55 finNFe=4 + NFref (chave 44); `tpNF` auto pelo 1º dígito do CFOP (1/2/3=entrada, 5/6/7=saída); `idDest` auto interna/interestadual; `pag=[{tPag:90, vPag:0}]`
- `transmitir_nfce(payload) -> (status_str, dict)` — POST /nfce; retorna "autorizada"|"rejeitada" (HTTP 200 ≠ autorizada — checa `res_json.status`)
- `transmitir_nfe(payload) -> (status_str, dict)` — POST /nfe; retorna "autorizada"|"rejeitada"|"processando"
- `cancelar_nfce(documento_id, justificativa, modelo=65) -> (bool, dict)` — POST /{nfce|nfe}/{id}/cancelamento; roteia por prefixo do id
- `inutilizar_faixa(cnpj, ano, serie, numero_inicial, numero_final, justificativa, modelo=55) -> (bool, dict)` — POST /{nfe|nfce}/inutilizacoes (exige `ambiente` no body)
- `baixar_xml(documento_id, modelo=65) -> (bool, bytes|dict)` — GET /{recurso}/{id}/xml
- `baixar_pdf(documento_id, modelo=65, resumido=False, logotipo=True, nome_fantasia=True, qrcode_lateral=False, largura=80, mensagem_rodape="") -> (bool, bytes|dict)` — GET /{recurso}/{id}/pdf com query params NFC-e
- `baixar_xml_evento(documento_id, modelo=65, evento="cancelamento") -> (bool, bytes|dict)` — evento cancelamento/inutilizacao
- `baixar_pdf_evento(documento_id, modelo=65, evento="cancelamento") -> (bool, bytes|dict)`
- `consultar_documento(documento_id, modelo=65, cnpj=None, ambiente=None) -> (bool, dict)` — resolve chave(44)/referencia(UUID)/id ACBr; se chave/referencia + cnpj, busca via GET /{recurso}?cpf_cnpj&chave|referencia + POST /{recurso}/{id}/sincronizar; consulta final por id
- `consultar_status_nfe(referencia_ou_chave) -> (status_str, dict)` — GET /nfe/{id} legado

Chamado por: `notas.py` (todos os endpoints de emissão/consulta/cancelamento/inutilização/export), `integracao.py` (receber-venda/reenviar/consultar/inutilizar/xml/pdf), `admin.py` (sincronizar_empresa_acbr), `empresas.py` (testar_conexao/sincronizar/certificado), `exportador_notas.py` (baixar_xml/pdf/eventos)

### certificado_service.py — parse .pfx local
- `UPLOAD_DIR = "uploads/certificados"` (garante existência no import)
- `save_certificado_file(empresa_id, file: UploadFile) -> str` — só aceita `.pfx/.p12`; salva em `cert_empresa_{id}.pfx`
- `parse_certificado(file_path, senha) -> dict` — cryptography pkcs12; extrai `vencimento`, `emissor` (CN), `sujeito` (CN), `base64`; 400 senha errada

Chamado por: `empresas.py:upload_certificado`

### email_service.py — SMTP síncrono
Constantes: `ASSUNTO_PADRAO`, `MENSAGEM_PADRAO` (com placeholders `{contador}`/`{empresa}`/`{periodo}`)
- Classe `EmailAttachment(filename, content, content_type=None)` — guess mimetype fallback octet-stream
- `_split_addrs(raw) -> list[str]` — aceita `,` ou `;`
- `enviar_email(*, to, subject, body_text, cc=None, reply_to=None, attachments=(), body_html=None) -> None` — SMTP_SSL port 465 Hostinger; raise RuntimeError se envs faltando
- `aplicar_template(texto, *, contador, empresa, periodo, fallback) -> str` — substituição manual (evita KeyError de `str.format`)

Chamado por: `envio_contador.py:enviar_para_contador`

### envio_contador.py — envio pro contador (Central v3)
Exceções: `ContadorNaoConfiguradoError`, `SmtpNaoConfiguradoError`, `SemNotasNoPeriodoError`
- `@dataclass ResultadoEnvio(ok, periodo_ref, destinatarios, qtd_notas, erro=None)`
- `_garantir_smtp()`, `_garantir_contador(empresa)`
- `periodo_mes_atual_ate_agora() -> (datetime, datetime)`
- `periodo_mes_anterior_completo() -> (datetime, datetime)` — base do cron
- `_periodo_ref(inicio) -> str` "YYYY-MM"
- `_ja_enviou_periodo(session, empresa_id, periodo_ref) -> bool` — idempotência
- `_carregar_notas_periodo(session, empresa_id, inicio, fim) -> list[Nota]` — só autorizada/cancelada/inutilizada
- `enviar_para_contador(*, session, empresa, inicio, fim, disparado_por, assunto_override=None, mensagem_override=None) -> ResultadoEnvio` — valida + carrega notas + `preparar_lote` + envia + grava `EnvioContadorLog` (ok=True ou ok=False+erro re-raise)
- `enviar_contador_cron(session) -> list[dict]` — filtra `envio_automatico_contador=True AND dia_envio_contador==today.day AND !bloqueada AND !deletada_em`; skip se `_ja_enviou_periodo`; sempre envia mês fechado anterior

Chamado por: `contador.py:enviar_contador_manual`, `scheduler.py:_job_enviar_contador`

### exportador_notas.py — empacota ZIP+relatório
- `formatar_periodo(inicio, fim) -> str` "01/09/2026 a 30/09/2026"
- `formatar_periodo_mensal(inicio) -> str` "Setembro/2026"
- `_modelo_da_nota(nota) -> int` — prefixo acbr_id vence
- `_pasta_da_nota(nota) -> str` — "Canceladas"/"Inutilizadas"/"NFC-e"/"NF-e"
- `@dataclass ResumoExport(qtd_nfce_autorizadas, qtd_nfe_autorizadas, qtd_canceladas, qtd_inutilizadas, valor_total_autorizadas, empresa_nome, empresa_cnpj, periodo_label, notas_resumo)` + `.qtd_total`
- `@dataclass LoteExportado(zip_bytes, filename, resumo, falhas)`
- `resumir(empresa, notas, inicio, fim) -> ResumoExport` — só dados locais (não bate na ACBr)
- `_gerar_relatorio_pdf(resumo, notas) -> bytes` — reportlab A4, cabeçalho + tabela paginada
- `preparar_lote(empresa, notas, inicio, fim, *, incluir="ambos", acbr_service=None) -> LoteExportado` — RELATORIO.pdf primeiro, XMLs/PDFs por pasta, extras `_CANCELAMENTO.xml/pdf` e `_INUTILIZACAO.xml/pdf`, RELATORIO_FALHAS.txt se algo deu erro

Chamado por: `notas.py:exportar_notas_lote/preview_exportar_lote`, `envio_contador.py:enviar_para_contador`

### scheduler.py — APScheduler in-process
- Módulo global `_scheduler: BackgroundScheduler | None = None`
- `_job_enviar_contador()` — wrapper síncrono; abre `Session(engine)` + `asyncio.run(enviar_contador_cron(session))`
- `iniciar_scheduler()` — idempotente; no-op se `not settings.envio_contador_cron_ativo`; registra job `envio_contador_diario` CronTrigger(hour=9, minute=0) UTC
- `parar_scheduler()` — shutdown wait=False

Chamado por: `main.py:on_startup/on_shutdown`

### seed_company.py — script CLI standalone
- `seed()` — cria Usuario `christian.silva@netminas.com.br` senha `123456` + Empresa Innobyte (CNPJ 15278447000102 Lavras/MG SN) + RegraFiscal NCM `71131900` CFOP 5102 CSOSN 102
- Rodado via `python -m app.services.seed_company` (`__main__`)
- **Divergência**: NCM aqui é 71131900 (ouro), enquanto os defaults dos routers (`empresas.py`/`admin.py`) usam `61091000` (algodão) — nenhum representa o negócio real

### xml_parser.py — parser NF-e para devolução
Namespace: `NS = {"n": "http://www.portalfiscal.inf.br/nfe"}`
- `_text/_float` helpers XPath com fallback
- `cfop_inverso(cfop_original, uf_emit=None, uf_dest=None) -> Optional[str]` — mapa direto (5101→1201, etc.) + regra de classe (5/6/7 ↔ 1/2/3); corrige interna/interestadual pela UF
- `_extrair_destinatario_de_emitente(root) -> dict` — emitente da nota original vira destinatário da devolução
- `_extrair_itens(root, uf_emit=None, uf_dest=None) -> list` — extrai ICMS (CST ou CSOSN), PIS, COFINS, IPI (CST vira 49 se original 00/50/99)
- `parse_nfe_xml(xml_bytes) -> dict` — retorna `{chave_referenciada, natureza_operacao_sugerida, destinatario, itens, valor_total_original}`; extrai chave de `infNFe/@Id` ou `protNFe/infProt/chNFe`

Chamado por: `notas.py:preview_devolucao_upload/preview_devolucao_por_chave`

## Scheduler
- Único job: `envio_contador_diario` — CronTrigger `hour=9, minute=0` UTC (≈06:00 BRT) diário 1x
- Filtra empresas por `dia_envio_contador == today.day` (1..28)
- Envia mês fechado (mês anterior); idempotente via `EnvioContadorLog(ok=True)`
- Disparado em: `main.py:on_startup` → `iniciar_scheduler()`
- No VPS: `ENVIO_CONTADOR_CRON_ATIVO=true` em prod, false em hml/dev
- Assume 1 worker uvicorn por container

## Armadilhas conhecidas

- **Seed de regra fiscal divergente**: `empresas.py:_criar_regra_fiscal_padrao` semeia `cbs_cclass_trib='000000'` (rejeita cStat 1023 na 1ª emissão); `admin.py:_criar_regra_fiscal_padrao_local` semeia `'000001'` + `ibs_uf_aliquota=0.1`. Empresa criada pelo `/empresas/` nasce quebrada até fix manual.
- **`seed_company.py` NCM 71131900** (joias ouro) diverge dos defaults dos routers (`61091000` algodão) — nenhum dos dois é o real do cliente.
- **Model `Certificado` é dead code**: nenhum caminho grava nele; cert real vai direto em `Empresa.certificado_base64/senha`.
- **URLs hardcoded `http://localhost:8000/...`** em `notas.py:criar_e_transmitir_nota/reenviar_nota_rejeitada/reprocessar_nota` gravam URL absoluta local no campo `xml_url/pdf_url` do model; quebra quando dono acessa link direto (mitigado porque `_urls_integracao` do integracao.py gera path relativo, mas o campo do model contamina outros consumidores).
- **`nota.acbr_id` pode ficar como UUID `referencia`** em timeout: código atualmente NÃO grava UUID em `chave_acesso` (correção pós-Elma s1 nº14 2026-09-29), mas grava em `acbr_id` — `_resolver_modelo_e_id_acbr` só reconhece `nfc_`/`nfe_`, então UUID cai no ramo default do modelo.
- **`consultar_status_nota` (notas.py)** só chama `consultar_status_nfe` (rota antiga que só bate GET /nfe/{id}) — não passa cnpj e não faz fallback por chave/referencia como `consultar_documento` faz na `/integracao/notas/{id}/consultar`. Para NFC-e o path `/nfe/{id}` retorna 404.
- **`_TOKEN_CACHE` é global do módulo** — ambientes hom e prod são separados pela key `(client_id, env)` mas ambos compartilham o mesmo processo.
- **`montar_payload_nfce` ainda tem defaults `numero=None, serie=1`** com fallback `random.randint(1, 999999)` — se algum caller esquecer de passar, queima nNF random em prod (bug histórico Innobyte NFC-e nNF 160794).
- **`empresas.py:sincronizar_acbr` não faz backup do estado antes** de sobrescrever `acbr_ultimo_status`.
- **JWT sem tz-aware**: pattern de `datetime.utcnow()` naive espalhado (fix pontual em `admin.py:_inicio_do_mes` e em migrations que exigiram pin do sqlmodel==0.0.22).
- **SPA fallback middleware** só atua se `frontend_dist/` existe; em dev local sem build, `/admin/empresas` no F5 retorna 401 JSON.
- **`obter_alertas` (contador.py)** normaliza `certificado_vencimento` tz-aware pra naive, mas o resto do código usa naive; incoerência com `admin.py:_inicio_do_mes` que é tz-aware.
- **CORS `allow_origins=["*"]`** — permissivo demais pra prod; `allow_credentials=False` compensa parcialmente.
- **`_extrair_rejeicao` só é chamado quando `nota.status in _STATUS_COM_ERRO`** (rejeitada/denegada/pendente_consulta); mudanças de status posterior não retriggeram parsing.
- **`Nota.usuario_id: int = Field(default=1)`** — default silencioso pra 1 se caller esquecer; risco de nota órfã atribuída a "usuário 1".
- **`InutilizacaoRequest.numero_final - numero_inicial > 999`** — validação errada: SEFAZ aceita até 999 números INCLUSIVE, o check devia ser `>= 999` ou `> 998`. Do jeito atual permite exatamente 1000 números por lote.
