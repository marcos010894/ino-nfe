# InnoFiscal — Frontend (arquitetura interna)

Doc pra dev que vai dar manutenção no código. Terse, foco em "o que faz cada tela + endpoints que chama + estado principal + funções principais".

Cross-ref: doc backend em [`./backend.md`](./backend.md).

## Stack

- React 19 + TypeScript + Vite + Tailwind
- React Router (v6 idiom)
- axios (via `lib/api.ts` com interceptor)
- Auth JWT em `localStorage['@inno:token']`
- Gráficos: `recharts` (só na Home)
- Ícones: `lucide-react`
- Sem Redux/Context global; sem framework de forms — tudo useState puro

## Layout de pastas

```
frontend/src/
├── main.tsx           bootstrap (StrictMode + <App/>)
├── App.tsx            roteador + guards
├── index.css          tokens Tailwind
├── components/
│   └── Layout.tsx     shell (sidebar recolhível + menu + rodapé usuário)
├── lib/
│   ├── api.ts         axios com Authorization Bearer automático
│   ├── auth.ts        setToken/getToken/removeToken/isAuthenticated + TOKEN_KEY
│   └── formatters.ts  formatCPF/CNPJ/CEP/Telefone + unformat
└── pages/
    ├── Login.tsx
    ├── Cadastro.tsx
    ├── SSO.tsx
    ├── dashboard/     Home (visão geral com gráficos)
    ├── documentos/    NotasRecebidas (rascunhos vindos da integração)
    ├── empresas/      EmpresasList, EmpresaForm, EmitirNota,
    │                  EmitirNotaAdmin, EmitirDevolucao,
    │                  CentralDocumentos, RegrasFiscaisList, RegraFiscalForm
    └── admin/         DashboardAdmin, EmpresasAdmin (painel master)
```

Não existe `hooks/` nem `utils/` — só `lib/`.

## App.tsx — rotas

| Path | Componente | Guard | Descrição curta |
|---|---|---|---|
| `/login` | `Login` | `PublicRoute` (redir `/` se logado) | Form de login |
| `/cadastro` | `Cadastro` | `PublicRoute` | Auto-cadastro do dono |
| `/sso` | `SSO` | nenhum (grava JWT recebido) | Entrada SSO via token de integração |
| `/` | `Layout` > `Home` | `Layout` valida `/auth/me` | Dashboard operador |
| `/empresas` | `EmpresasList` | Layout | Lista empresas do dono |
| `/empresas/nova` | `EmpresaForm` | Layout | Criar empresa |
| `/empresas/:id` | `EmpresaForm` | Layout | Editar empresa + cert + numeração + inutilização |
| `/empresas/:id/regras` | `RegrasFiscaisList` | Layout | Lista regras fiscais |
| `/empresas/:id/regras/nova` | `RegraFiscalForm` | Layout | Nova regra |
| `/empresas/:id/regras/:regraId` | `RegraFiscalForm` | Layout | Editar regra |
| `/emitir` | `EmitirNota` | Layout | Tela operador (read-only sobre rascunho) |
| `/emitir/admin` | `EmitirNotaAdmin` | senha `010894` inline | Tela dev JSON/manual |
| `/emitir/devolucao` | `EmitirDevolucao` | Layout | NF-e 55 devolução |
| `/documentos` | `CentralDocumentos` | Layout | Central v3 (tabs, contador, export) |
| `/documentos/rascunhos` | `NotasRecebidas` | Layout | Rascunhos vindos da integração |
| `/admin` | `Navigate → /admin/dashboard` | — | Redirect |
| `/admin/dashboard` | `DashboardAdmin` | `is_admin` inline (`Navigate /`) | Métricas globais |
| `/admin/empresas` | `EmpresasAdmin` | `is_admin` inline | Painel master + impersonate |
| `*` | `Navigate → /` | — | Catch-all |

## main.tsx

Renderiza `<StrictMode><App /></StrictMode>` em `#root`. Sem providers extras (nenhum Query/Redux/Context wrapper). Só importa `./index.css` (Tailwind).

## Shell — components/Layout.tsx

- Sidebar recolhível: `localStorage['sidebar_collapsed_<email>']` (chave por usuário; troca de login não herda preferência).
- Menu items:

| Nome | Path | adminOnly |
|---|---|---|
| Dashboard | `/` | não |
| Empresas | `/empresas` | não |
| Emitir Nota | `/emitir` | não |
| Emitir Devolução | `/emitir/devolucao` | não |
| Documentos | `/documentos` | não |
| Notas Recebidas | `/documentos/rascunhos` | não |
| Admin · Dashboard | `/admin/dashboard` | sim |
| Admin · Empresas | `/admin/empresas` | sim |

- Topbar: sem topbar dedicada; no rodapé da sidebar mostra avatar (inicial do nome), nome, email e botão Sair.
- Endpoints chamados: `GET /auth/me` (pega usuário + `is_admin`; falha limpa token e cai pra /login).
- Guard: se `!isAuthenticated()` ou `/auth/me` falhar → `<Navigate to="/login" replace />`.

## Utilitários compartilhados (lib/)

| Símbolo | Arquivo | O que faz |
|---|---|---|
| `api` (axios) | `lib/api.ts` | `baseURL` = `''` em prod (same-origin, nginx) ou `VITE_API_URL`/`http://localhost:8000` em dev; interceptor injeta `Authorization: Bearer <token>` automático |
| `TOKEN_KEY` | `lib/auth.ts` | Constante `'@inno:token'` |
| `setToken/getToken/removeToken/isAuthenticated` | `lib/auth.ts` | Wrappers de `localStorage` |
| `formatCPF/CNPJ/CEP/Telefone` | `lib/formatters.ts` | Máscaras client-side |
| `unformat` | `lib/formatters.ts` | Remove tudo que não é dígito |
| `parseUTC(iso)` | duplicado em `EmpresasAdmin.tsx` e `EmpresaForm.tsx` (não vive em lib) | Anexa `Z` quando falta pra `new Date()` interpretar UTC direito (backend serializa datetime naive) |

Não existe `hooks/` nem `utils/` — só `lib/` com esses 3 arquivos.

## Páginas

### Login — pages/Login.tsx
- Rota: `/login`
- O que faz: form email/senha, POSTa `/auth/login`, grava JWT em `@inno:token` e navega pra `/`.
- Endpoints: `POST /auth/login`
- Estado: `email`, `senha`, `mostrarSenha`, `erro`, `loading`
- Componentes filhos: —
- Funções: `handleLogin()` — trata 422 (formato) vs `err.response.data.detail`.

### Cadastro — pages/Cadastro.tsx
- Rota: `/cadastro`
- O que faz: auto-cadastro público do dono. Valida senha ≥6 chars + confirmação. Sucesso → redirect `/login` em 2s.
- Endpoints: `POST /auth/register` (envia `cpf`/`telefone` sem máscara via `unformat`).
- Estado: `nome`, `email`, `cpf`, `telefone`, `senha`, `confirmacaoSenha`, `mostrarSenha`, `mostrarConfirmacao`, `erro`, `sucesso`, `loading`.
- Funções: `handleCadastro()`.

### SSO — pages/SSO.tsx
- Rota: `/sso?token=<jwt>[&rascunho=<id>][&redirect=<rota>][&empresa_id=<id>]`
- O que faz: recebe JWT curto (15min) do backend, grava em `@inno:token`, valida `redirect` contra whitelist e `navigate(destino, { replace: true })` pra tirar token da URL.
- Whitelist redirect: `/emitir` (default), `/documentos`, `/documentos/rascunhos`, `/`.
- Endpoints: nenhum (é só handoff de token).
- Estado: `erro`.

### Home (Dashboard) — pages/dashboard/Home.tsx
- Rota: `/`
- O que faz: cards (notas mês, volume, empresas ativas, rejeições) + 4 gráficos (Area faturamento 7d, Pie status hoje, Bar histórico 6m, Line ticket médio 4 semanas). Badge "Visão admin — dados globais" quando `escopo === 'global'`.
- Endpoints: `GET /dashboard/resumo`
- Estado: `resumo`, `erro`, `loading`
- Componentes filhos: `DeltaBadge` (delta % vs mês anterior).
- Dependência: `recharts`.

### EmpresasList — pages/empresas/EmpresasList.tsx
- Rota: `/empresas`
- O que faz: tabela do dono com status certificado (vencido/30d/válido) e status ACBr. Botão "Testar Conexão ACBr" global.
- Endpoints: `GET /empresas/`, `GET /empresas/acbr/status`
- Estado: `empresas`, `loading`, `acbrStatus` (union: idle/testing/ok/error)
- Funções: `carregarEmpresas()`, `testarAcbr()`, `getCertificadoStatus()`.

### EmpresaForm — pages/empresas/EmpresaForm.tsx
- Rotas: `/empresas/nova`, `/empresas/:id`
- O que faz: form da empresa (dados, endereço com viacep, fiscal, upload cert .pfx). Se admin: bloco "Acesso do cliente" (email/senha/token API Key), toggle bloqueada, código InnoSystem. Preview de próximo nNF NF-e/NFC-e. Inutilização de faixa (só edit) com quebra automática em lotes de 999 e confirm se >5 lotes.
- Endpoints:
  - `GET /auth/me` (detectar admin)
  - Admin: `GET /admin/empresas/{id}`; Cliente: `GET /empresas/` (find local)
  - `GET /empresas/{id}/notas/proximo-numero?modelo=55|65`
  - `POST/PUT /admin/empresas` ou `/empresas/`
  - `POST /empresas/{id}/certificado` (multipart)
  - `POST /empresas/{id}/notas/inutilizacoes`
  - `POST /empresas/{id}/sincronizar-acbr`
  - Externo (fetch nativo, sem `api`): `brasilapi.com.br/api/cnpj/v1/{cnpj}`, `viacep.com.br/ws/{cep}/json/`
- Estado relevante: `formData` (razao_social, cnpj, csc_id, csc_token, serie_nfe/nfce, `proximo_nnf_inicial_nfe/nfce`, `codigo_cliente_innosystem`, `bloqueada`, ...), `donoEmail/Nome/Senha/Confirma` (admin), `tokenIntegracao`, `certFile/certSenha/certMetaExibido/certAtivo`, `proximoNfe/Nfce`, `inutModelo/Ini/Fin/Just/Loading/Status`, `sincronizandoAcbr/acbrStatusMsg`.
- Funções: `handleCnpjChange` (auto-busca BrasilAPI), `handleCepChange` (auto viacep), `handleSubmit` (POST/PUT + upload cert em rota separada + nav de volta), `recarregarProximos`, `handleInutilizar`, `handleSincronizarAcbr`, `copiarToken`.
- Componente filho: `SwitchLiberada`.

### RegrasFiscaisList — pages/empresas/RegrasFiscaisList.tsx
- Rota: `/empresas/:id/regras`
- O que faz: lista tabular (nome, CFOP, NCM padrão, padrão sim/não).
- Endpoints: `GET /empresas/{id}/regras/`
- Estado: `regras`, `loading`.

### RegraFiscalForm — pages/empresas/RegraFiscalForm.tsx
- Rotas: `/empresas/:id/regras/nova`, `/empresas/:id/regras/:regraId`
- O que faz: form com 6 tabs (Base, ICMS, ICMS-ST/FCP/DIFAL, IPI/II, PIS/COFINS, Reforma Tributária IBS/CBS/IS + regimes especiais). Datalist com 15 NCMs sugeridos (joias/eletro/vestuário) no campo `ncm_padrao`.
- Endpoints:
  - `GET /empresas/{id}/regras/` (find da regra sendo editada)
  - `POST /empresas/{id}/regras/`
  - `PUT /empresas/{id}/regras/{regraId}`
  - `DELETE /empresas/{id}/regras/{regraId}`
- Estado: `formData` (~30 campos), `aba`, `loading`, `salvando`, `erro`.
- Validações client: CFOP 4 dígitos, NCM 8 dígitos.
- Funções: `handleSubmit` (sanitiza `''`→`null`), `handleDelete`, `handleChange`, `handleNumberChange`.

### EmitirNota — pages/empresas/EmitirNota.tsx
- Rota: `/emitir?rascunho=<id>[&empresa_id=<id>]`
- O que faz: tela do operador. Rascunho é read-only. Preview do próximo nNF, confirm modal, transmite, polling assíncrono, exibe DANFE/cupom preview. Modal "Editar endereço" (viacep) faz PATCH no rascunho pra destravar rejeições de `enderDest`. Cadeado no rodapé abre "gaveta técnica" com senha `010894` (payload enviado / resposta / validações / logs). Toast simples de mensagens.
- Endpoints:
  - `GET /empresas/`
  - `GET /integracao/rascunhos/{rascunhoId}`
  - `GET /empresas/{empresaId}/notas/proximo-numero?modelo=`
  - `POST /empresas/{empresaId}/notas/` (transmissão)
  - `GET /integracao/notas/{notaId}` (polling)
  - `DELETE /integracao/rascunhos/{id}`
  - `PATCH /integracao/rascunhos/{rascunhoId}/endereco`
  - Externo: viacep dentro do modal endereço.
- Estado: `empresas`, `empresaId`, `rascunho`, `etapa` (ocioso/transmitindo/autorizada/rejeitada/processando/invalidada), `notaEmitida`, `previewOpen/Modelo/Numero/Serie/Fonte/Loading/Erro`, `editarEnderecoOpen`, `gavetaAberta`, `modalSenhaAberto/senhaInput/erroSenha/abaGaveta`, `pollingActive`, `toast`.
- Componentes filhos internos: `ClienteCard`, `LinhaTotal`, `EditarEnderecoModal`, `BotaoEmitir`, `ResultadoTransmitindo/Processando/Autorizada/Rejeitada/Invalidada`, `PreviewArea`, `CupomNFCePreview`, `DanfePreview`, `BoxDanfe`, `MiniQR`, `GavetaTecnica`.
- Funções: `abrirPreview`, `emitir` (com `numeroOverride`), `confirmarEmissaoPreview`, `iniciarPolling` (tenta até estado final), `excluirRascunho`, `abrirCadeado`, `validarSenha`.

### EmitirNotaAdmin — pages/empresas/EmitirNotaAdmin.tsx
- Rota: `/emitir/admin`
- O que faz: escape hatch dev. `GateSenhaAdmin` bloqueia com senha `010894`. Duas abas de entrada: **JSON** colado (com validação) ou **Manual** (cliente + itens + pagamento). Mostra preview payload/venda, transmite, polling, baixa XML/PDF.
- Endpoints: mesmos do `/emitir` (`GET /empresas/`, `GET /integracao/rascunhos/{id}`, `GET /empresas/{id}/notas/proximo-numero`, `POST /empresas/{id}/notas/`, `POST /empresas/{id}/notas/{notaId}/consultar-status`, `GET /empresas/{id}/notas/{id}/xml|/pdf`).
- Estado: `modoEntrada`, `jsonVenda/Valido/erroJson`, campos manuais cliente + `itensManuais`+ `novoItem`+ `descontoManual`+`meioPagamento`, `previewVenda`, `previewOpen/Modelo/Numero/Serie/Fonte/Loading/Erro/JsonPayload`, `resultado`, `pollingActive`.
- Funções: `handleJsonChange` (parse + validação estrutural), `abrirPreviewAdmin`, `emitirDocumento`, `baixarXML`, `baixarPDF`.

### EmitirDevolucao — pages/empresas/EmitirDevolucao.tsx
- Rota: `/emitir/devolucao`
- O que faz: emite NF-e 55 devolução. 3 origens: upload XML original, busca por chave (44 dígitos), preenchimento manual. Seletor de classe CFOP (auto pela UF ou 1/2/3/5/6/7xxx). Editor de destinatário + itens + transporte.
- Endpoints:
  - `GET /empresas/`
  - `POST /empresas/{id}/notas/devolucao/preview` (upload XML multipart)
  - `GET /empresas/{id}/notas/devolucao/preview-chave?chave=...`
  - `POST /empresas/{id}/notas/devolucao`
  - `GET /empresas/{id}/notas/{id}/xml|/pdf`
- Estado: `origem`, `previewCarregado`, `chaveInput`, `chaveReferenciada`, `motivo`, `naturezaOperacao`, `destinatario`, `itens`, `transporte`, `classeCfop`, `resultado`, `erroEmissao`, `erroPreview`.
- Funções: `uploadXml`, `buscarPorChave`, `transmitir`, `baixarXML`, `baixarPDF`.

### CentralDocumentos — pages/empresas/CentralDocumentos.tsx
- Rota: `/documentos`
- O que faz: Central v3. Tabs topo (NFC-e/NF-e/Inutilizadas), banner de alertas, seletor de período com presets (hoje/ontem/esta semana/últimos 7/este mês (até hoje)/mês passado/por data — escolher) + navegador ←→, busca client-side, filtro server-side por status. Ações por nota: baixar XML, baixar PDF, copiar chave, consultar status na SEFAZ, cancelar (justificativa), reprocessar (edita JSON e reemite), inutilizar (justificativa), abrir drawer de detalhes. Config contador (nome/emails/dia/envio automático/assunto/mensagem) + envio manual pro contador com preview do período (inclui inutilizadas desde 2026-09-30).
- Endpoints:
  - `GET /empresas/`
  - `GET /empresas/{id}/notas/` (com params: filtroStatus, período, aba, busca)
  - `GET /empresas/{id}/notas/{id}/xml|/pdf`
  - `POST /empresas/{id}/notas/{id}/consultar-status`
  - `POST /empresas/{id}/notas/{id}/cancelar`
  - `GET /empresas/{id}/notas/{id}/reprocessar-preview`
  - `PUT /empresas/{id}/notas/{id}/reprocessar`
  - `POST /empresas/{id}/notas/{id}/inutilizar`
  - `GET /empresas/{id}/notas/exportar` (blob)
  - `GET /empresas/{id}/notas/exportar-preview`
  - `GET /empresas/{id}/alertas`
  - `GET /empresas/{id}/contador`
  - `PUT /empresas/{id}/contador`
  - `POST /empresas/{id}/contador/enviar`
- Estado: `abaAtiva`, `busca`, `alertas`, `contadorConfig`, `preview`, `filtroStatus`, `preset`, `periodoRef`, `customInicio/Fim`, `notaSelecionadaCancel/Reprocessar/Inutilizar`, `notaDetalhe` (drawer), modais de config/enviar/preview export, `envioDataInicio/Fim/Assunto/Mensagem`.
- Funções: `carregarEmpresas`, `carregarNotas`, `carregarAlertas`, `carregarContadorConfig`, `salvarConfigContador`, `abrirEnviarContador`, `atualizarPreviewEnvio`, `dispararEnvioContador`, `abrirPreviewExport`, `executarExportacao`, `executarCancelamento`, `executarReprocessamento`, `executarInutilizacao`, `abrirModalReprocessar`, `consultarStatus`, `baixarXML`, `baixarPDF`, `copiarChave`, `resolverIntervalo` (helper de presets).

### NotasRecebidas — pages/documentos/NotasRecebidas.tsx
- Rota: `/documentos/rascunhos`
- O que faz: tabela de rascunhos vindos via integração. Botão "Gerar Nota" navega pra `/emitir?rascunho=<id>`. Lixeirinha exclui (destrava venda no InnoSystem). Mostra o Token de Integração (API Key) do usuário logado.
- Endpoints:
  - `GET /integracao/rascunhos`
  - `GET /auth/me` (pega `token_integracao`)
  - `DELETE /integracao/rascunhos/{id}`
- Estado: `rascunhos`, `tokenIntegracao`, `loading`, `excluindoId`.
- Funções: `carregarRascunhos`, `handleEmitir`, `handleExcluir`.

### DashboardAdmin — pages/admin/DashboardAdmin.tsx
- Rota: `/admin/dashboard`
- O que faz: métricas globais master (empresas ativas/bloqueadas/deletadas/usuarios, notas do mês por modelo, valor total, top 5 empresas). Guard: `/auth/me` valida `is_admin` e faz `Navigate to="/"` se não for.
- Endpoints: `GET /auth/me`, `GET /admin/metricas`.
- Estado: `me`, `meLoaded`, `metricas`, `loading`, `erro`.

### EmpresasAdmin — pages/admin/EmpresasAdmin.tsx
- Rota: `/admin/empresas`
- O que faz: painel master. Guard `is_admin`. Lista TODAS empresas + dono + status cert/ACBr + notas mês. Chips de filtro (Todas/Vencem 30d/Vencidos/Sem cert/Bloqueadas/ACBr inativo/Lixeira) com contadores. Banners de alerta (30d/vencidos). Botão "Testar Conexão ACBr". Ações por linha: **Acessar** (impersonate — abre nova aba `/sso` com JWT do dono), Gerenciar (link `/empresas/{id}`), Bloquear/Desbloquear, Deletar (soft-delete), Restaurar (na Lixeira). Modal `confirm` com variantes danger/warn/ok.
- Endpoints:
  - `GET /auth/me`
  - `GET /admin/empresas?incluir_deletadas=true`
  - `GET /empresas/acbr/status`
  - `POST /admin/empresas/{id}/impersonate`
  - `PATCH /admin/empresas/{id}/bloquear`
  - `DELETE /admin/empresas/{id}`
  - `POST /admin/empresas/{id}/restaurar`
- Estado: `me`, `empresas`, `filtro` (union), `busca`, `confirm` (modal state), `banner`, `acbrStatus`, `impersonandoId`.
- Funções: `carregar`, `impersonarEabrir` (window.open nova aba), `testarAcbr`, `bloquear`, `deletar`, `restaurar`. Helpers locais: `parseUTC`, `fmtDataBR`, `diasAteVencimento`, `fmtCNPJ`.

## Fluxos importantes (visão de código)

### 1. SSO InnoSystem → EmitirNota
- Passo 1: `App.tsx` mapeia `/sso` sem PublicRoute — sempre entra.
- Passo 2: `pages/SSO.tsx` lê `token`/`rascunho`/`redirect`/`empresa_id` de `useSearchParams`, valida whitelist, `setToken()` em `lib/auth.ts`, monta destino e `navigate(destino, { replace: true })` (tira token da URL).
- Passo 3: `pages/empresas/EmitirNota.tsx` lê `?rascunho=` e `?empresa_id=`, faz `GET /integracao/rascunhos/{id}` + `GET /empresas/` e prioriza a empresa da query.

### 2. Emitir NFC-e/NF-e (fluxo operador)
- Passo 1: rascunho carregado em `EmitirNota` (`GET /integracao/rascunhos/{id}`).
- Passo 2: `abrirPreview(modelo)` → `GET /empresas/{id}/notas/proximo-numero?modelo=` mostra numero+serie+fonte no modal.
- Passo 3: `confirmarEmissaoPreview()` → `emitir()` → `POST /empresas/{id}/notas/` com `rascunho_id` + `numero` explícito.
- Passo 4: se `status === 'processando'` (NF-e assíncrona), `iniciarPolling(notaId)` bate `GET /integracao/notas/{id}` até estado final.
- Passo 5: `ResultadoAutorizada` monta `PreviewArea` (CupomNFCePreview ou DanfePreview).

### 3. Central de Documentos v3 (export + envio contador)
- Passo 1: `CentralDocumentos.carregarNotas()` faz `GET /empresas/{id}/notas/` filtrando por aba/status/período (server-side).
- Passo 2: `abrirEnviarContador()` chama `GET /empresas/{id}/contador` e `GET /empresas/{id}/notas/exportar-preview` pra preencher assunto/mensagem/preview quantidades.
- Passo 3: `dispararEnvioContador()` faz `POST /empresas/{id}/contador/enviar` com período + destinatários + assunto + mensagem.
- Passo 4: Botão exportar → `GET /empresas/{id}/notas/exportar?...` como blob, baixa .zip local.

### 4. Painel Master — impersonate
- Passo 1: `EmpresasAdmin` guard: `GET /auth/me` → `Navigate "/"` se `!is_admin`.
- Passo 2: `impersonarEabrir(emp)` → `POST /admin/empresas/{id}/impersonate` retorna `sso_url` já assinada.
- Passo 3: `window.open(sso_url, '_blank')` — nova aba grava JWT do dono no localStorage DELA, não sobrescreve token do admin na aba atual.

### 5. Rescue rascunho (lixeira + editar endereço)
- Lixeira: `NotasRecebidas.handleExcluir(id)` → `DELETE /integracao/rascunhos/{id}` (destrava venda no InnoSystem).
- Editar endereço: `EmitirNota` → botão `Pencil` abre `EditarEnderecoModal`. Modal chama viacep, envia `PATCH /integracao/rascunhos/{rascunhoId}/endereco` com CEP/logradouro/numero/complemento/bairro/cidade/uf/codigo_municipio. Sem depender de release do InnoSystem.

## Convenções

- **JWT**: `localStorage['@inno:token']` (constante `TOKEN_KEY` em `lib/auth.ts`).
- **Fetch**: sempre via `import api from '../lib/api'` (axios com interceptor); `Authorization: Bearer <token>` automático. Chamadas externas (BrasilAPI/viacep) usam `fetch()` nativo.
- **baseURL**: prod = same-origin (`''`, nginx roteia); dev = `VITE_API_URL` ou `http://localhost:8000`.
- **Rotas admin**: `/admin/...` — guard `is_admin` inline em cada página (não há `ProtectedRoute` global; só `Layout` valida autenticação básica).
- **parseUTC**: helper local (não em lib) — anexa `Z` ao ISO se faltar; usado em `EmpresasAdmin` e `EmpresaForm` porque backend serializa `datetime.utcnow()` naive.
- **Senha técnica**: `010894` hardcoded em `EmitirNota.tsx` (`SENHA_TECNICA`) e `EmitirNotaAdmin.tsx` (`SENHA_ADMIN_ACCESS`).
- **Tratamento erro**: padrão `err.response?.data?.detail || 'msg default'`. Arrays (FastAPI validation) são join com ` | `.
- **HTTP 200 com rejeição SEFAZ**: rotas de emissão retornam 200 com `data.status='rejeitada'` — nunca confiar em HTTP status, sempre inspecionar `res.data.status`.
- **Tailwind**: paleta custom com tokens semânticos (`bg-i9`, `text-i9`, `bg-i9-tint`, `bg-card`, `bg-bg`, `border-line`, `text-ink/muted/ink-soft`, `text-ok/warn/pend/gold`, `rounded-DEFAULT`).
- **Ícones**: `lucide-react` em todo lugar. Gráficos: `recharts` (só Home).
- **Sem hooks/utils compartilhados**: helpers de formatação/parse são duplicados inline nas páginas quando precisam.

## SPA fallback do nginx

Quando uma rota React colide exato com uma rota da API (`/admin/empresas` é tanto rota do painel master quanto rota do FastAPI), um F5 direto na URL cairia em JSON 401. O middleware do backend `SpaHtmlFallbackMiddleware` intercepta respostas 401/403/404 quando o `Accept` inclui `text/html` e devolve `index.html` — deixa o SPA renderizar a rota e a chamada AJAX subsequente é que trata a auth.
