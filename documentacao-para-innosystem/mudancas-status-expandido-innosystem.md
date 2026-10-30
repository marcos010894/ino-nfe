# Mudanças de Status Expandidas — `?com_mudancas=true`

**Ambiente prod:** `https://app.innofiscal.com.br`
**Ambiente hml:** `https://hml.innofiscal.com.br`

Atualização do bloco `mudancas_recentes` do `GET /integracao/notas?com_mudancas=true`. **A URL, o shape e as regras de uso continuam iguais** — a única diferença é que agora o bloco também traz os status abaixo, não só `cancelada`.

> Documento complementa a seção 2 de `numero-venda-e-cancelamento-retroativo.md`.

---

## O que mudou

`mudancas_recentes` agora inclui notas em qualquer um destes 5 status, assim que o status é atingido:

| `status_atual` | Quando entra no bloco |
|----------------|----------------------|
| `autorizada`   | SEFAZ autorizou a nota (cStat 100) |
| `cancelada`    | Cancelamento pós-autorização (como já era) |
| `rejeitada`    | SEFAZ rejeitou (cStat ≠ 100 / não denegada) |
| `denegada`     | SEFAZ denegou (cStat 110/301/302) |
| `inutilizada`  | Inutilização de numeração pelo `POST /integracao/inutilizar/{id}` |

A regra de cursor é a mesma: uma vez que a nota apareceu no bloco, não volta na próxima chamada. Se o status mudar de novo depois (ex: `rejeitada` → reprocessada → `autorizada`), ela reaparece com o status novo.

---

## Shape

Idêntico ao anterior — mesmos campos:

```json
{
  "notas": [ ... ],
  "mudancas_recentes": [
    {
      "id": 199,
      "numero": 1,
      "serie": 1,
      "modelo": "65",
      "chave_acesso": "",
      "numero_venda": "V-1032",
      "status_atual": "rejeitada",
      "atualizado_em": "2026-10-02T09:14:03",
      "motivo": "O campo 'InfNFe.Emit.EnderEmit.XLgr' não corresponde ao formato esperado."
    },
    {
      "id": 201,
      "numero": 4,
      "serie": 1,
      "modelo": "55",
      "chave_acesso": "31260968490286000174550010000000041123456789",
      "numero_venda": "1849",
      "status_atual": "autorizada",
      "atualizado_em": "2026-10-02T10:02:11",
      "motivo": "Autorizado o uso da NF-e"
    },
    {
      "id": 180,
      "numero": 7,
      "serie": 1,
      "modelo": "55",
      "chave_acesso": "",
      "numero_venda": "",
      "status_atual": "inutilizada",
      "atualizado_em": "2026-10-01T18:30:00",
      "motivo": "Erro de digitação, numeração descartada."
    }
  ]
}
```

**Observações sobre os campos:**

- `chave_acesso` pode vir vazia (`""`) em `rejeitada` (nunca foi aceita pela SEFAZ) e `inutilizada` (não gera chave).
- `numero` pode vir `null` em notas que nunca chegaram a receber nNF.
- `motivo` é string nunca `null`:
  - `rejeitada` / `denegada` → motivo da rejeição (cStat + mensagem).
  - `autorizada` → geralmente `"Autorizado o uso da NF-e"` (ou vazio).
  - `cancelada` → justificativa do cancelamento.
  - `inutilizada` → justificativa da inutilização.

---

## Como o InnoSystem usa

A mesma URL que o polling já faz:

```
GET /integracao/notas?ids=1,2,3&com_mudancas=true
```

1. Ler `res.notas` como sempre (não mudou).
2. Ler `res.mudancas_recentes` — pra cada item, atualizar o status da nota correspondente no ERP (`id` ou `chave_acesso`), gravar o `motivo` quando fizer sentido.
3. Deduplicar por `(id, status_atual)` — se já aplicou aquele par, ignora.

Se `mudancas_recentes` vier vazio, não faz nada.

---

## Retro-compat

- Shape **não mudou**. Mesmos campos, mesmos nomes.
- Quem só tratava `status_atual == "cancelada"` continua funcionando — só não vai processar os status novos.
- Histórico já foi marcado como notificado no lado do InnoFiscal. O InnoSystem **só vai receber eventos daqui pra frente** (não vem flood de notas antigas).
- Sem `com_mudancas=true` na URL: continua o array puro de antes.

---

## Autenticação

Header `X-API-Key` — o mesmo token já em uso. Sem mudança.
