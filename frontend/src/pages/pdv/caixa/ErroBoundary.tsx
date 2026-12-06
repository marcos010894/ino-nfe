// V1.2 Caixa · Error Boundary — captura exception em qualquer filho e mostra
// mensagem clara na UI, em vez de tela branca. Também loga no console.

import { Component, type ReactNode } from 'react';

type State = { erro: Error | null };

export class ErroBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { erro: null };

  static getDerivedStateFromError(erro: Error): State {
    return { erro };
  }

  componentDidCatch(erro: Error, info: unknown) {
    // Log pro console pra inspeção no DevTools.
    // eslint-disable-next-line no-console
    console.error('[Caixa Boundary] crash:', erro, info);
  }

  render() {
    if (!this.state.erro) return this.props.children;
    const msg = this.state.erro.message || String(this.state.erro);
    return (
      <div
        role="alert"
        style={{
          position: 'fixed',
          inset: 0,
          background: 'rgba(9, 18, 34, .5)',
          display: 'grid',
          placeItems: 'center',
          zIndex: 60,
          padding: 16,
        }}
      >
        <div
          style={{
            background: '#fff',
            padding: 24,
            borderRadius: 12,
            maxWidth: 560,
            width: '100%',
            boxShadow: '0 24px 64px rgba(0, 0, 0, .3)',
            fontFamily: 'system-ui, sans-serif',
            color: '#0F1E33',
          }}
        >
          <h2 style={{ margin: '0 0 8px', fontSize: 20 }}>
            Deu um erro no caixa.
          </h2>
          <p style={{ margin: '0 0 12px', color: '#4A5B73', fontSize: 14 }}>
            A gente registrou no console do navegador (F12). Recarregue a página
            pra voltar.
          </p>
          <pre
            style={{
              margin: 0,
              padding: 10,
              background: '#F6F9FE',
              borderRadius: 8,
              fontSize: 12,
              overflow: 'auto',
              maxHeight: 200,
              color: '#B42318',
            }}
          >
            {msg}
          </pre>
          <button
            type="button"
            onClick={() => window.location.reload()}
            style={{
              marginTop: 14,
              height: 44,
              padding: '0 18px',
              borderRadius: 10,
              background: '#1450C2',
              color: '#fff',
              border: 0,
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            Recarregar
          </button>
        </div>
      </div>
    );
  }
}
