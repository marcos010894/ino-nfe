# SSO InnoFiscal → InnoSystem (Etiquetas) — Handoff de deploy

Doc pra o próximo agente que vai subir essas mudanças em produção. Implementação já feita, build-ready. Nada foi deployado ainda.

**O que esse SSO faz:** usuário loga no InnoFiscal, abre o perfil, cola o `sso_token` que copiou do InnoSystem (`innobyte-frontend.fly.dev` → "Token SSO (InnoFiscal)"). A partir daí o item **Etiquetas** aparece no menu lateral do InnoFiscal e abre o InnoSystem já logado em nova aba. Token fixo, trocado server-to-server por ticket single-use de 60s. Token nunca passa pelo browser.

**SSO é bidirecional:** quando o cliente abre Etiquetas via SSO, o InnoFiscal passa junto a `X-API-Key` dele. O InnoSystem guarda e usa pra chamar a API de produtos do InnoFiscal e alimentar a tela de impressão em lote. Isso é automático — primeira vez que o cliente clica no "Etiquetas", libera. Veja seção **"Produtos pro InnoSystem"** abaixo.

Contratos externos (InnoSystem, ambiente `https://innobyte.fly.dev`):
- `POST /api/sso/ticket` — header `X-SSO-Token: <token>` + opcional `X-Innofiscal-Api-Key: <token_integracao>` → `{ticket, expires_in}` ou 401 genérico
- Frontend abre `https://innobyte-frontend.fly.dev/sso?ticket=<ticket>`

---

## Arquivos tocados

### Backend

| Arquivo | Tipo | O que |
|---|---|---|
| `backend/alembic/versions/9f8e7d6c5b4a_add_innosystem_sso_token_to_usuarios.py` | NOVO | Migração: adiciona coluna `innosystem_sso_token` String(128) nullable em `usuarios`. `down_revision = 'b2c3d4e5f6c4'` |
| `backend/app/models/usuario.py` | EDIT | Campo `innosystem_sso_token: Optional[str]` |
| `backend/app/schemas/usuario.py` | EDIT | `UsuarioResponse` ganha `tem_innosystem_sso_token: bool` (flag, não o valor). Novos schemas `InnosystemTokenRequest` e `InnosystemTokenResponse` |
| `backend/app/api/auth.py` | EDIT | Novos endpoints `GET /auth/me/innosystem-token` e `PATCH /auth/me/innosystem-token` (validação 20..128 chars, sem whitespace). `get_me` passa a computar o flag |
| `backend/app/core/config.py` | EDIT | 3 settings novas (override via env): `innosystem_api_base_url`, `innosystem_web_base_url`, `innosystem_sso_timeout_seconds` |
| `backend/app/api/innosystem.py` | NOVO + EDIT | Router `/innosystem`. `POST /innosystem/sso-link` chama InnoSystem server-to-server com httpx. Agora envia junto o header `X-Innofiscal-Api-Key: {current_user.token_integracao}` pra SSO bidirecional. Mapeia 401/429/5xx/timeout/JSON inválido pra HTTPException com mensagem legível |
| `backend/app/api/integracao.py` | EDIT | Novo endpoint `GET /integracao/produtos?busca=&empresa_id=&limit=&offset=` — auth via `X-API-Key` existente, lista produtos de todas as empresas do usuário. Retorna `{items, total, limit, offset}` com `{id, empresa_id, empresa_nome, codigo, ean, nome, ncm, preco_venda, ativo}` por produto. É o endpoint que o InnoSystem consome na tela de impressão em lote |
| `backend/app/main.py` | EDIT | Import + `include_router(innosystem.router)` |

### Frontend

| Arquivo | Tipo | O que |
|---|---|---|
| `frontend/src/pages/Perfil.tsx` | NOVO | Página `/perfil`. Carrega `GET /auth/me/innosystem-token`, salva/limpa via `PATCH`. Tem reveal/hide, paste direto, warning "trate como senha" |
| `frontend/src/App.tsx` | EDIT | `<Route path="perfil" element={<Perfil />} />` |
| `frontend/src/components/Layout.tsx` | EDIT | Tipo `MeUser` ganha `tem_innosystem_sso_token?`. Novo handler `abrirEtiquetas` (abre aba em branco ANTES do await — fugir de popup-blocker — depois `POST /innosystem/sso-link`). Nav agora aceita items com `onClick` além de `path`. Dois items novos: **Etiquetas** (visível só quando `tem_innosystem_sso_token=true`) e **Meu perfil** |

Nenhuma dependência nova: `httpx` já está em `requirements.txt`; `lucide-react` já tem os ícones `Tag` e `UserCog`.

---

## Deploy — passo a passo

Ordem importa. Se o backend subir com o código novo mas sem a migração aplicada, `GET /auth/me` quebra com `Unknown column 'innosystem_sso_token'`.

### 1. Env vars (opcional; defaults já apontam pra prod)

Setar no VPS/Fly apenas se quiser override:

```
INNOSYSTEM_API_BASE_URL=https://innobyte.fly.dev
INNOSYSTEM_WEB_BASE_URL=https://innobyte-frontend.fly.dev
INNOSYSTEM_SSO_TIMEOUT_SECONDS=8.0
```

Os defaults em `core/config.py` já batem com a prod do InnoSystem. Pode pular esse passo.

### 2. Backend — migração + deploy

```bash
cd backend
# Em venv com requirements.txt instalado
alembic upgrade head
# Deve avançar de b2c3d4e5f6c4 → 9f8e7d6c5b4a
# Confirma:
alembic current   # espera: 9f8e7d6c5b4a (head)
```

Depois sobe a imagem backend como de costume (Docker Compose do VPS, ou `flyctl deploy` se for Fly).

### 3. Frontend — build + deploy

```bash
cd frontend
# Node 20+ obrigatório
nvm use 20
npm run build
# Sobe como de costume (Docker Compose do VPS)
```

### 4. Smoke test pós-deploy

```bash
# Backend responde?
curl -s https://inno-fiscal.fly.dev/health
# {"status":"ok"}

# Endpoint SSO novo existe? (precisa auth; só testa que não é 404)
curl -s -o /dev/null -w "%{http_code}\n" -X POST https://inno-fiscal.fly.dev/innosystem/sso-link
# Esperado: 401 (não autenticado) — se 404, o router não subiu.

# Frontend serve /perfil?
curl -s -o /dev/null -w "%{http_code}\n" https://inno-fiscal.fly.dev/perfil
# Esperado: 200 (SPA fallback)
```

Teste manual (1 usuário real):
1. Login no InnoFiscal.
2. Menu → **Meu perfil**.
3. Cola um `sso_token` válido do InnoSystem (pegar em `innobyte-frontend.fly.dev` → Token SSO (InnoFiscal) → Revelar → Copiar).
4. Salvar. Deve aparecer o badge "Ativo".
5. Recarrega a página do InnoFiscal — item **Etiquetas** deve aparecer no menu.
6. Clica em **Etiquetas** → abre nova aba já logado no InnoSystem em `/`.

---

## Rollback

Se der ruim depois do deploy:

```bash
# 1. Baixa imagem backend pra tag anterior (docker-compose/Fly rollback)

# 2. Volta a migração (idempotente, só dropa a coluna):
cd backend
alembic downgrade -1
# Volta pra b2c3d4e5f6c4
```

A coluna é nullable e nunca é lida fora dos endpoints novos, então tecnicamente pode deixar aplicada mesmo com o backend anterior rodando (ele ignora a coluna). Rollback só do código também é seguro.

---

## Produtos pro InnoSystem

Novo endpoint público (autenticado via `X-API-Key` como `/integracao/notas`):

```
GET /integracao/produtos?busca=&empresa_id=&limit=50&offset=0
Header: X-API-Key: <token_integracao do usuário>
```

**Query params (todos opcionais):**

| Param | Tipo | Default | Nota |
|---|---|---|---|
| `busca` | string | — | LIKE em nome, código ou EAN (case-insensitive) |
| `empresa_id` | int | — | Filtra uma empresa específica do usuário |
| `apenas_ativos` | bool | true | `false` inclui inativos |
| `limit` | int 1..200 | 50 | |
| `offset` | int ≥ 0 | 0 | |

**Resposta (200):**

```json
{
  "items": [
    {
      "id": 42,
      "empresa_id": 3,
      "empresa_nome": "Padaria Pão Nosso",
      "codigo": "PAN001",
      "ean": "7891234567890",
      "nome": "Pão Francês 50g",
      "ncm": "19059090",
      "preco_venda": 0.85,
      "ativo": true
    }
  ],
  "total": 134,
  "limit": 50,
  "offset": 0
}
```

Mesmos códigos de erro que `/integracao/notas` (401 sem key / inválida, 403 inativo).

---

## Pontos de atenção

- **Token nunca em URL ou localStorage.** Só no DB do InnoFiscal e no header `X-SSO-Token` interno. O que vai pro browser é só o ticket single-use de 60s.
- **Rate limit.** O InnoSystem tem rate limit de 30 req/min por IP no `/api/sso/ticket`. Se o InnoFiscal ganhar muitos usuários simultâneos, considerar colocar um retry com backoff no `innosystem.py`.
- **Timeout 8s.** Se o InnoSystem demorar (ex: cold start), o botão volta erro "demorou pra responder". Primeiro clique após idle pode pegar isso.
- **Login tradicional do InnoSystem continua ativo.** Design decision confirmada com o dono — SSO é atalho, não substitui login direto.
- **InnoSystem não valida qual InnoFiscal chamou.** Hoje qualquer plataforma com o token acessa. Se precisar restringir origem, é nova feature no lado InnoSystem (allowlist de IP ou header compartilhado).

---

## Referências cruzadas

- Lado InnoSystem (contratos originais, já em prod): `etiquetas-sys/backend/app/routers/sso.py`
- Design decisions: team memory `.openclaude/projects/-Users-marcospaulomachadoazevedo-Documents-etiquetas-sys/memory/team/sso-design-decisions.md`
- Doc do fluxo oposto (InnoSystem → InnoFiscal, JWT + X-API-Key, legado): `documentacao-para-innosystem/consulta-notas-e-sso-innofiscal.md`
