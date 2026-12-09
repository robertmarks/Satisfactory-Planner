import { Component, type ReactNode } from 'react';
import { t } from '../i18n';

/** Shows the error instead of a blank page when rendering fails. Projects are autosaved, so reloading is safe. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  override state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  override componentDidCatch(error: Error, info: { componentStack?: string | null }) {
    console.error(error, info.componentStack);
  }

  override render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div role="alert" style={{ padding: 16, color: 'var(--fg, #ddd)', fontFamily: 'system-ui, sans-serif' }}>
        <h2>{t('Etwas ist schiefgelaufen.')}</h2>
        <p>{t('Dein Projekt wird automatisch gespeichert. Seite neu laden, um weiterzumachen.')}</p>
        <button onClick={() => location.reload()} style={{ minHeight: 44, padding: '0 16px' }}>
          {t('Seite neu laden')}
        </button>
        <details open style={{ marginTop: 16 }}>
          <summary>{t('Fehlerdetails')}</summary>
          <pre style={{ whiteSpace: 'pre-wrap', fontSize: 12 }}>{`${error.name}: ${error.message}\n${(error.stack ?? '').split('\n').slice(0, 8).join('\n')}`}</pre>
        </details>
      </div>
    );
  }
}
