// Barra do topo do PDV: logo, nome do caixa + empresa, pill online.
import { ShoppingCart, Wifi, WifiOff } from 'lucide-react';
import { useEffect, useState } from 'react';

type Empresa = { id: number; nome_fantasia?: string | null; razao_social?: string };

export default function PdvTopbar({
  empresa,
  operadorNome,
}: {
  empresa: Empresa | null;
  operadorNome: string;
}) {
  const [online, setOnline] = useState<boolean>(navigator.onLine);
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);

  const nomeEmpresa = empresa?.nome_fantasia || empresa?.razao_social || '—';

  return (
    <div
      className="flex items-center gap-4 px-4 py-2 text-white shrink-0"
      style={{ background: 'var(--ink)' }}
    >
      <div
        className="w-9 h-9 rounded-lg grid place-items-center shrink-0"
        style={{ background: 'var(--i9)' }}
      >
        <ShoppingCart size={18} />
      </div>
      <div className="flex flex-col leading-tight min-w-0">
        <b className="text-sm font-extrabold truncate">PDV · {nomeEmpresa}</b>
        <small className="text-xs opacity-70 truncate">Operador: {operadorNome}</small>
      </div>
      <div className="ml-auto flex items-center gap-2">
        <span
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold ${
            online ? 'bg-ok-tint text-ok' : 'bg-warn-tint text-warn'
          }`}
        >
          {online ? <Wifi size={12} /> : <WifiOff size={12} />}
          {online ? 'Online' : 'Sem internet'}
        </span>
      </div>
    </div>
  );
}
