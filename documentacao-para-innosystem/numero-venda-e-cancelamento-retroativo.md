# Nº da Venda + Cancelamento Retroativo

**Ambiente prod:** `https://app.innofiscal.com.br`
**Ambiente hml:** `https://hml.innofiscal.com.br`

Duas mudanças no contrato de integração — ambas retro-compatíveis (não quebra o que já roda).

---

## 1. Mandar o Nº da Venda no `POST /integracao/receber-venda`

Adicionar o campo `numero_pedido_externo` no payload da venda:

```json
{
  "cliente": { "nome": "Consumidor Exemplo", "cpf": "12345678909" },
  "itens": [
    { "codigo": "JOIA001", "nome": "Anel de Prata", "quantidade": 1, "valor_unitario": 150 }
  ],
  "pagamentos": [ { "meio_pagamento": "17", "valor": 150 } ],
  "numero_pedido_externo": "1750"
}
```

**Regras:**

- Campo opcional (string, até 64 caracteres).
- Aceita qualquer identificador da venda no InnoSystem (`1750`, `V-1750`, `2026/00001`).
- InnoFiscal grava numa coluna própria indexada da tabela `notas` e mostra na coluna **Nº Venda** da Central de Documentos.
- Se não mandar, a coluna aparece com traço (`—`).

---

## 2. Receber cancelamentos retroativos no polling — `?com_mudancas=true`

> **Atualização 2026-10-02:** `mudancas_recentes` agora também traz os status **autorizada / rejeitada / denegada / inutilizada**, além de `cancelada`. Shape e URL continuam idênticos — ver `mudancas-status-expandido-innosystem.md` pros detalhes dos status novos.

Hoje o InnoSystem para de consultar a nota depois que ela vira `autorizada`. Se o lojista cancelar depois, o ERP não fica sabendo.

Adicionar `com_mudancas=true` no `GET /integracao/notas` que o polling já faz. Esse parâmetro **muda o shape da resposta** — ler o novo shape.

**Sem o parâmetro (comportamento antigo):**

```
GET /integracao/notas?ids=1,2,3
```

Resposta:

```json
[ { "id": 1, "status": "autorizada", ... }, { "id": 2, ... } ]
```

**Com o parâmetro:**

```
GET /integracao/notas?ids=1,2,3&com_mudancas=true
```

Resposta:

```json
{
  "notas": [
    { "id": 1, "status": "autorizada", ... },
    { "id": 2, ... }
  ],
  "mudancas_recentes": [
    {
      "id": 137,
      "numero": 4,
      "serie": 1,
      "modelo": "55",
      "chave_acesso": "31260968490286000174550010000000041123456789",
      "numero_venda": "1749",
      "status_atual": "cancelada",
      "atualizado_em": "2026-09-19T14:22:11",
      "motivo": "Cancelamento a pedido do cliente."
    }
  ]
}
```

**Regras do bloco `mudancas_recentes`:**

- Traz notas do **mesmo usuário** (mesma X-API-Key) que foram **canceladas depois de autorizadas** e ainda não foram informadas.
- Cursor por nota do lado do InnoFiscal. Uma vez que a nota aparece no bloco, ela **não aparece de novo** na próxima chamada (`notificado_em` é marcado internamente).
- Máximo **50 itens por resposta**. Se cancelar mais de 50 num mesmo intervalo, o excedente sai na próxima chamada com `com_mudancas=true`.
- `mudancas_recentes` pode vir vazio (`[]`) — normal, só significa que nada foi cancelado desde a última vez.
- `mudancas_recentes` é **independente** dos filtros `ids`, `status`, `modelo`, `empresa_id` — sempre traz cancelamentos de qualquer nota do usuário.

**Como o InnoSystem usa:**

1. No polling que já roda (dos rascunhos/notas em curso), trocar a URL adicionando `&com_mudancas=true`.
2. Ler `res.notas` do mesmo jeito que lia o array de antes.
3. Ler `res.mudancas_recentes` — pra cada item, atualizar o status da nota correspondente no ERP pra `cancelada` (bater por `id` ou `chave_acesso`).

Se em algum polling `mudancas_recentes` vier vazio, não faz nada — só continua o fluxo normal.

---

## Autenticação

Header `X-API-Key` (o mesmo token de integração que já usa). Sem mudança.

---

## Retro-compat

- Sem `numero_pedido_externo` no payload: continua funcionando (só perde a coluna Nº Venda).
- Sem `com_mudancas=true` na URL: continua retornando `List` puro (comportamento antigo).
- Não precisa migrar tudo de uma vez. Pode adotar as duas separadamente.
