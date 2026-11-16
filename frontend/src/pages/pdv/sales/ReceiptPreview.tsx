// Prévia do comprovante não-fiscal na tela + utilitário de HTML para impressão.

export interface NotaInfo {
  modelo: 'NFC-e' | 'NF-e';
  numero: number;
  id: number;
}

export interface ReceiptData {
  loja: { nome: string; endereco: string; cnpj: string };
  numero: number;
  feita_em: string;
  cliente: string | null;
  subtotal: number;   // centavos
  desconto: number;   // centavos
  total: number;      // centavos
  troco: number;      // centavos
  nota: NotaInfo | null;
  itens: { seq: number; codigo: string; nome: string; quantidade: number; preco: number; preco_tabela: number }[];
  pagamentos: { forma: string; valor: number; parcelas: number }[];
}

const n = (c: number) => (c / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 });

function dateTime(iso: string): string {
  const d = new Date(iso);
  return `${d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' })} ${d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`;
}

/** Componente de prévia na tela (simula papel térmico 80 mm). */
export function ReceiptPreview({ data: d, via }: { data: ReceiptData; via: number }) {
  return (
    <div
      className="font-mono text-xs leading-relaxed mx-auto"
      style={{ maxWidth: 300, background: '#fff', color: '#000', padding: '12px 8px' }}
    >
      <div className="text-center font-bold">{d.loja.nome}</div>
      <div className="text-center text-gray-500">{d.loja.endereco}</div>
      <div className="text-center text-gray-500">CNPJ {d.loja.cnpj}</div>
      <div className="border-t border-dashed border-gray-300 my-1" />
      <div className="text-center font-bold">COMPROVANTE DE VENDA</div>
      <div className="text-center text-gray-500">Não é documento fiscal</div>
      {via > 1 && (
        <div className="text-center font-extrabold my-1 border border-black px-2 py-0.5 inline-block">
          {via}ª VIA
        </div>
      )}
      <div className="flex justify-between mt-1">
        <span>Venda nº {d.numero}</span>
        <span>{dateTime(d.feita_em)}</span>
      </div>
      {d.cliente && <div>Cliente: {d.cliente}</div>}
      <div className="border-t border-dashed border-gray-300 my-1" />
      {d.itens.map((i) => (
        <div key={i.seq}>
          <div>{i.nome}</div>
          <div className="flex justify-between">
            <span>{i.quantidade} x {n(i.preco)}</span>
            <span>{n(i.quantidade * i.preco)}</span>
          </div>
        </div>
      ))}
      <div className="border-t border-dashed border-gray-300 my-1" />
      <div className="flex justify-between">
        <span>Subtotal</span><span>{n(d.subtotal)}</span>
      </div>
      {d.desconto > 0 && (
        <div className="flex justify-between">
          <span>Desconto</span><span>-{n(d.desconto)}</span>
        </div>
      )}
      <div className="flex justify-between font-bold">
        <span>TOTAL</span><span>R$ {n(d.total)}</span>
      </div>
      <div className="border-t border-dashed border-gray-300 my-1" />
      {d.pagamentos.map((p, i) => (
        <div key={i} className="flex justify-between">
          <span>{p.forma}{p.parcelas > 1 && ` ${p.parcelas}x`}</span>
          <span>{n(p.valor)}</span>
        </div>
      ))}
      {d.troco > 0 && (
        <div className="flex justify-between">
          <span>Troco</span><span>{n(d.troco)}</span>
        </div>
      )}
      <div className="border-t border-dashed border-gray-300 my-1" />
      <div className="text-center text-gray-500">
        {d.nota ? `${d.nota.modelo} nº ${d.nota.numero}` : 'Venda sem nota fiscal'}
      </div>
    </div>
  );
}

/** Gera HTML para impressão em janela do navegador. */
export function createReceiptHtml(d: ReceiptData, via: number): string {
  const rows = d.itens.map((i) =>
    `<div>${i.nome}</div><div class="kv"><span>${i.quantidade} x ${n(i.preco)}</span><span>${n(i.quantidade * i.preco)}</span></div>`,
  ).join('');
  const pags = d.pagamentos.map((p) =>
    `<div class="kv"><span>${p.forma}${p.parcelas > 1 ? ` ${p.parcelas}x` : ''}</span><span>${n(p.valor)}</span></div>`,
  ).join('');

  return `<!doctype html><html><head><meta charset="utf-8">
<style>
  body{font-family:monospace;font-size:11px;width:300px;margin:0 auto;padding:8px}
  .c{text-align:center} .b{font-weight:bold} .kv{display:flex;justify-content:space-between}
  hr{border:none;border-top:1px dashed #aaa;margin:4px 0}
  .via{display:inline-block;border:1px solid #000;padding:1px 6px;font-weight:800;margin:3px 0}
</style></head><body>
<div class="c b">${d.loja.nome}</div>
<div class="c">${d.loja.endereco}</div>
<div class="c">CNPJ ${d.loja.cnpj}</div>
<hr><div class="c b">COMPROVANTE DE VENDA</div>
<div class="c">Não é documento fiscal</div>
${via > 1 ? `<div class="c"><span class="via">${via}ª VIA</span></div>` : ''}
<div class="kv"><span>Venda nº ${d.numero}</span><span>${dateTime(d.feita_em)}</span></div>
${d.cliente ? `<div>Cliente: ${d.cliente}</div>` : ''}
<hr>${rows}<hr>
<div class="kv"><span>Subtotal</span><span>${n(d.subtotal)}</span></div>
${d.desconto > 0 ? `<div class="kv"><span>Desconto</span><span>-${n(d.desconto)}</span></div>` : ''}
<div class="kv b"><span>TOTAL</span><span>R$ ${n(d.total)}</span></div>
<hr>${pags}
${d.troco > 0 ? `<div class="kv"><span>Troco</span><span>${n(d.troco)}</span></div>` : ''}
<hr><div class="c">${d.nota ? `${d.nota.modelo} nº ${d.nota.numero}` : 'Venda sem nota fiscal'}</div>
</body></html>`;
}
