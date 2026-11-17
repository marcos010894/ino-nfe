// Tipos do PDV V1. Todo dinheiro em CENTAVOS (number).

export type Produto = {
  id: number;
  codigo: string;
  ean: string | null;
  nome: string;
  venda: number;        // em REAIS (vem do backend)
  ativo: boolean;
};

export type Launch = {
  seq: number;          // ordem global dentro da venda
  code: string;         // código do produto (fonte de verdade da linha)
  qty: number;          // sempre inteiro >= 1
  price: number;        // centavos — preço final do item (pode ter sido editado)
};

export type Discount =
  | { type: '%'; value: number }    // 0 < value <= 100
  | { type: 'R$'; value: number }   // centavos > 0
  | null;

export type Method =
  | 'pix'
  | 'dinheiro'
  | 'credito'
  | 'debito'
  | 'crediario'
  | 'vale';

export type Payment = {
  id: number;
  method: Method;
  amount: number;       // centavos
  inst: number;         // parcelas (1-6, só vale pra crédito)
};

export type CustomerEndereco = {
  logradouro?: string | null;
  numero?: string | null;
  complemento?: string | null;
  bairro?: string | null;
  cidade?: string | null;
  uf?: string | null;
  cep?: string | null;
  codigo_municipio?: string | null;
};

export type Customer =
  | { tipo: 'cadastrado'; id: number; nome: string; documento?: string | null; endereco?: CustomerEndereco | null }
  | { tipo: 'livre'; nome: string }
  | null;

export type Sale = {
  id: string;           // uuid, idempotência
  launches: Launch[];
  seq: number;          // próximo seq a ser atribuído
  discount: Discount;
  customer: Customer;
  payments: Payment[];
  pid: number;          // próximo id de payment
};

export type PayState = 'empty' | 'falta' | 'ok' | 'troco' | 'excesso';

export type GroupedLine = {
  code: string;
  price: number;        // preço efetivo (centavos)
  qty: number;
  catalogPrice: number; // centavos, preço do catálogo original
  seqs: number[];       // seqs dos launches agrupados, asc
  total: number;        // centavos (qty * price)
};
