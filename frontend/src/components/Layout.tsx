import { useEffect, useState } from 'react';
import { Outlet, Navigate, useNavigate, Link, useLocation } from 'react-router-dom';
import { LayoutDashboard, Building2, FileText, Files, LogOut, Undo2, ShieldCheck, Gauge, ChevronLeft, ChevronRight, Users, Package, ShoppingCart, Tag, UserCog } from 'lucide-react';
import { isAuthenticated, removeToken } from '../lib/auth';
import api from '../lib/api';

type MeUser = { nome: string; email: string; is_admin?: boolean; tem_innosystem_sso_token?: boolean };
type EmpresaModulos = {
  modulo_clientes?: boolean;
  modulo_produtos?: boolean;
  modulo_pdv?: boolean;
};

// Chave de persistência por usuário. Cobre o caso de trocar de login no mesmo
// browser sem carregar a preferência do usuário anterior.
const storageKeyFor = (email: string) => `sidebar_collapsed_${email}`;

export default function Layout() {
  const navigate = useNavigate();
  const location = useLocation();
  const [loading, setLoading] = useState(true);
  const [user, setUser] = useState<MeUser | null>(null);
  const [collapsed, setCollapsed] = useState<boolean>(false);
  // União dos módulos liberados em QUALQUER empresa do usuário. Vazio enquanto
  // não carrega — ao menos uma empresa libera o módulo = item do menu aparece.
  // Admin tem acesso irrestrito (vê tudo).
  const [modulos, setModulos] = useState<{ clientes: boolean; produtos: boolean; pdv: boolean }>({
    clientes: false,
    produtos: false,
    pdv: false,
  });
  // Estado do botão Etiquetas — pedir o link SSO pode demorar (chamada
  // server-to-server externa). Enquanto roda, desabilita o item.
  const [abrindoEtiquetas, setAbrindoEtiquetas] = useState(false);

  useEffect(() => {
    if (!isAuthenticated()) {
      setLoading(false);
      return;
    }

    api.get('/auth/me')
      .then(res => {
        setUser(res.data);
        // Restaura preferência do menu recolhido pra este usuário.
        const stored = localStorage.getItem(storageKeyFor(res.data.email));
        setCollapsed(stored === 'true');
        setLoading(false);
        // Busca empresas pra saber quais módulos aparecem no menu. Admin vê
        // tudo direto, sem precisar desse fetch.
        if (!res.data.is_admin) {
          api.get('/empresas/').then(r => {
            const lista: EmpresaModulos[] = r.data || [];
            setModulos({
              clientes: lista.some(e => e.modulo_clientes !== false),
              produtos: lista.some(e => e.modulo_produtos !== false),
              pdv: lista.some(e => e.modulo_pdv !== false),
            });
          }).catch(() => {
            // Fallback: mostra tudo (comportamento legado) se endpoint falhar
            setModulos({ clientes: true, produtos: true, pdv: true });
          });
        }
      })
      .catch(() => {
        removeToken();
        setLoading(false);
      });
  }, []);

  // Persiste mudanças no menu logo que o user está carregado.
  useEffect(() => {
    if (user) {
      localStorage.setItem(storageKeyFor(user.email), String(collapsed));
    }
  }, [collapsed, user]);

  if (loading) {
    return <div className="min-h-screen bg-bg flex items-center justify-center font-bold text-muted">Carregando...</div>;
  }

  if (!isAuthenticated() || !user) {
    return <Navigate to="/login" replace />;
  }

  const handleLogout = () => {
    removeToken();
    navigate('/login');
  };

  // Admin vê todos os módulos sempre. Dono só vê os que estão liberados em
  // pelo menos uma das empresas dele.
  const verModulo = (key: 'clientes' | 'produtos' | 'pdv') =>
    !!user.is_admin || modulos[key];

  /**
   * Abre o módulo Etiquetas (InnoSystem) em nova aba. Pede ao backend um link
   * SSO single-use, que expira em ~60s. O token nunca passa pelo browser.
   */
  const abrirEtiquetas = async () => {
    if (abrindoEtiquetas) return;
    setAbrindoEtiquetas(true);
    // Abre a aba ANTES do await — senão navegadores bloqueiam como popup.
    const janela = window.open('', '_blank');
    try {
      const r = await api.post<{ url: string }>('/innosystem/sso-link');
      if (janela) {
        janela.location.href = r.data.url;
      } else {
        // Popup bloqueado — redireciona na mesma aba como fallback.
        window.location.href = r.data.url;
      }
    } catch (e: any) {
      janela?.close();
      const detail = e?.response?.data?.detail || 'Não foi possível abrir o módulo Etiquetas.';
      alert(detail);
    } finally {
      setAbrindoEtiquetas(false);
    }
  };

  type NavItem = {
    name: string;
    icon: React.ReactNode;
    adminOnly: boolean;
    show: boolean;
    path?: string;
    onClick?: () => void;
    disabled?: boolean;
  };

  const allNavItems: NavItem[] = [
    { name: 'Dashboard', path: '/', icon: <LayoutDashboard size={18} />, adminOnly: false, show: true },
    { name: 'Empresas', path: '/empresas', icon: <Building2 size={18} />, adminOnly: false, show: true },
    { name: 'Clientes', path: '/clientes', icon: <Users size={18} />, adminOnly: false, show: verModulo('clientes') },
    { name: 'Produtos', path: '/produtos', icon: <Package size={18} />, adminOnly: false, show: verModulo('produtos') },
    { name: 'PDV', path: '/pdv', icon: <ShoppingCart size={18} />, adminOnly: false, show: verModulo('pdv') },
    { name: 'Emitir Nota', path: '/emitir', icon: <FileText size={18} />, adminOnly: false, show: true },
    { name: 'Emitir Devolução', path: '/emitir/devolucao', icon: <Undo2 size={18} />, adminOnly: false, show: true },
    { name: 'Documentos', path: '/documentos', icon: <Files size={18} />, adminOnly: false, show: true },
    { name: 'Notas Recebidas', path: '/documentos/rascunhos', icon: <FileText size={18} />, adminOnly: false, show: true },
    // Etiquetas: só aparece se o usuário salvou o token SSO no perfil.
    {
      name: abrindoEtiquetas ? 'Abrindo…' : 'Etiquetas',
      icon: <Tag size={18} />,
      adminOnly: false,
      show: !!user.tem_innosystem_sso_token,
      onClick: abrirEtiquetas,
      disabled: abrindoEtiquetas,
    },
    { name: 'Meu perfil', path: '/perfil', icon: <UserCog size={18} />, adminOnly: false, show: true },
    { name: 'Admin · Dashboard', path: '/admin/dashboard', icon: <Gauge size={18} />, adminOnly: true, show: true },
    { name: 'Admin · Empresas', path: '/admin/empresas', icon: <ShieldCheck size={18} />, adminOnly: true, show: true },
    { name: 'Admin · Auditoria SEFAZ', path: '/admin/sefaz', icon: <ShieldCheck size={18} />, adminOnly: true, show: true },
  ];
  const navItems = allNavItems.filter(item => item.show && (!item.adminOnly || user.is_admin));

  const sidebarWidth = collapsed ? 'md:w-16' : 'md:w-64';

  return (
    <div className="min-h-screen bg-bg flex flex-col md:flex-row">
      {/* Sidebar */}
      <aside className={`relative w-full ${sidebarWidth} bg-card border-r border-line flex flex-col shrink-0 transition-[width] duration-200`}>
        {/* Botão redondo de recolher — na borda direita do aside, sempre visível */}
        <button
          onClick={() => setCollapsed(c => !c)}
          className="hidden md:flex absolute top-6 -right-3 z-20 w-6 h-6 items-center justify-center rounded-full bg-card border border-line shadow-sm text-muted hover:text-i9 hover:border-i9 transition-colors"
          title={collapsed ? 'Expandir o menu' : 'Recolher o menu'}
        >
          {collapsed ? <ChevronRight size={14} /> : <ChevronLeft size={14} />}
        </button>

        <div className={`${collapsed ? 'px-3 py-6' : 'p-6'} border-b border-line`}>
          <div className="text-xl font-extrabold text-i9 tracking-tight flex items-center gap-1 justify-center md:justify-start">
            i9<span className="text-gold">·</span>
            {!collapsed && <small className="text-ink font-bold">InnoNFe</small>}
          </div>
        </div>

        <nav className={`flex-1 ${collapsed ? 'p-2' : 'p-4'} flex flex-col gap-1`}>
          {navItems.map(item => {
            const isActive = !!item.path && location.pathname === item.path;
            const baseClass = `flex items-center gap-3 ${collapsed ? 'justify-center px-2 py-2.5' : 'px-3 py-2.5'} rounded-lg text-sm font-semibold transition-colors ${isActive ? 'bg-i9-tint text-i9-dark' : 'text-muted hover:bg-line-soft hover:text-ink'} ${item.disabled ? 'opacity-50 cursor-wait' : ''}`;
            if (item.path) {
              return (
                <Link
                  key={item.path}
                  to={item.path}
                  title={collapsed ? item.name : undefined}
                  className={baseClass}
                >
                  {item.icon}
                  {!collapsed && item.name}
                </Link>
              );
            }
            return (
              <button
                key={item.name}
                type="button"
                onClick={item.onClick}
                disabled={item.disabled}
                title={collapsed ? item.name : undefined}
                className={baseClass + ' text-left'}
              >
                {item.icon}
                {!collapsed && item.name}
              </button>
            );
          })}
        </nav>

        <div className={`${collapsed ? 'p-2' : 'p-4'} border-t border-line`}>
          <div className={`flex items-center gap-3 mb-4 ${collapsed ? 'justify-center' : 'px-2'}`}>
            <div className="w-8 h-8 rounded-full bg-i9-tint flex items-center justify-center text-i9 font-bold text-sm shrink-0" title={collapsed ? `${user.nome} — ${user.email}` : undefined}>
              {user.nome.charAt(0).toUpperCase()}
            </div>
            {!collapsed && (
              <div className="overflow-hidden">
                <div className="text-sm font-bold text-ink truncate">{user.nome}</div>
                <div className="text-xs text-muted truncate">{user.email}</div>
              </div>
            )}
          </div>
          <button
            onClick={handleLogout}
            title={collapsed ? 'Sair' : undefined}
            className={`w-full flex items-center ${collapsed ? 'justify-center' : 'justify-center gap-2'} px-3 py-2 text-sm font-semibold text-warn hover:bg-warn-tint rounded-lg transition-colors`}
          >
            <LogOut size={16} />
            {!collapsed && 'Sair'}
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 overflow-auto p-4 md:p-8">
        <div className="mx-auto w-full">
          <Outlet />
        </div>
      </main>
    </div>
  );
}
