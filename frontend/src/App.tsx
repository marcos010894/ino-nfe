import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import Login from './pages/Login';
import Cadastro from './pages/Cadastro';
import SSO from './pages/SSO';
import Layout from './components/Layout';
import Home from './pages/dashboard/Home';
import EmpresasList from './pages/empresas/EmpresasList';
import EmpresaForm from './pages/empresas/EmpresaForm';
import EmpresaFerramentas from './pages/empresas/EmpresaFerramentas';
import RegrasFiscaisList from './pages/empresas/RegrasFiscaisList';
import RegraFiscalForm from './pages/empresas/RegraFiscalForm';
import EmitirNota from './pages/empresas/EmitirNota';
import EmitirNotaAdmin from './pages/empresas/EmitirNotaAdmin';
import EmitirDevolucao from './pages/empresas/EmitirDevolucao';
import CentralDocumentos from './pages/empresas/CentralDocumentos';
import NotasRecebidas from './pages/documentos/NotasRecebidas';
import ClientesList from './pages/clientes/ClientesList';
import ClienteForm from './pages/clientes/ClienteForm';
import EmpresasAdmin from './pages/admin/EmpresasAdmin';
import DashboardAdmin from './pages/admin/DashboardAdmin';
import SefazAudit from './pages/admin/SefazAudit';
import CadastroProduto from './pages/produtos/CadastroProduto';
import ProdutosList from './pages/produtos/ProdutosList';
import Pdv from './pages/pdv/Pdv';
import Perfil from './pages/Perfil';
import { isAuthenticated } from './lib/auth';

function PublicRoute({ children }: { children: React.ReactNode }) {
  return isAuthenticated() ? <Navigate to="/" replace /> : <>{children}</>;
}

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/login" element={<PublicRoute><Login /></PublicRoute>} />
        <Route path="/cadastro" element={<PublicRoute><Cadastro /></PublicRoute>} />
        {/* SSO por Token de Integração — não checa autenticação prévia (o próprio
            fluxo grava o JWT). Se já houver sessão, o token novo sobrescreve. */}
        <Route path="/sso" element={<SSO />} />
        
        <Route path="/" element={<Layout />}>
          <Route index element={<Home />} />
          <Route path="empresas" element={<EmpresasList />} />
          <Route path="empresas/nova" element={<EmpresaForm />} />
          <Route path="empresas/:id" element={<EmpresaForm />} />
          <Route path="empresas/:id/ferramentas" element={<EmpresaFerramentas />} />
          <Route path="empresas/:id/regras" element={<RegrasFiscaisList />} />
          <Route path="empresas/:id/regras/nova" element={<RegraFiscalForm />} />
          <Route path="empresas/:id/regras/:regraId" element={<RegraFiscalForm />} />
          <Route path="emitir" element={<EmitirNota />} />
          {/* Tela dev (JSON/manual). Gated por senha 010894 dentro da própria página. */}
          <Route path="emitir/admin" element={<EmitirNotaAdmin />} />
          <Route path="emitir/devolucao" element={<EmitirDevolucao />} />
          <Route path="documentos" element={<CentralDocumentos />} />
          <Route path="documentos/rascunhos" element={<NotasRecebidas />} />
          <Route path="clientes" element={<ClientesList />} />
          <Route path="clientes/novo" element={<ClienteForm />} />
          <Route path="clientes/:id" element={<ClienteForm />} />
          {/* Master admin — guard is_admin inline em cada página (401 na API + Navigate no front). */}
          <Route path="admin" element={<Navigate to="/admin/dashboard" replace />} />
          <Route path="admin/dashboard" element={<DashboardAdmin />} />
          <Route path="admin/empresas" element={<EmpresasAdmin />} />
          <Route path="admin/sefaz" element={<SefazAudit />} />
          <Route path="produtos" element={<ProdutosList />} />
          <Route path="produtos/novo" element={<CadastroProduto />} />
          <Route path="pdv" element={<Pdv />} />
          <Route path="perfil" element={<Perfil />} />
        </Route>
        
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
}

