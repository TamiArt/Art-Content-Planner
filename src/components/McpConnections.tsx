import React, { useEffect, useState } from 'react';
import { McpOAuthInstructions, McpSecretPanel } from './McpConnectionInstructions';
import '../styles/mcp-connections.css';

interface McpToken {
  id: string;
  label: string;
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
}

interface CreatedToken {
  id: string;
  token: string;
}

const formatDate = (date: string) => new Date(date).toLocaleString('ru-RU');

const McpConnections: React.FC = () => {
  const [tokens, setTokens] = useState<McpToken[]>([]);
  const [label, setLabel] = useState('');
  const [newToken, setNewToken] = useState<CreatedToken | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [loadingTokens, setLoadingTokens] = useState(true);
  const [tokensLoaded, setTokensLoaded] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);

  const loadTokens = async () => {
    const response = await fetch('/api/mcp/tokens', { credentials: 'same-origin' });
    if (!response.ok) throw new Error('Не удалось загрузить токены. Войдите в аккаунт.');
    const result = await response.json() as { tokens: McpToken[] };
    setTokens(result.tokens);
    setTokensLoaded(true);
  };

  useEffect(() => {
    void loadTokens()
      .catch((reason: Error) => setError(reason.message))
      .finally(() => setLoadingTokens(false));
  }, []);

  const createToken = async () => {
    if (loading || newToken || !label.trim()) return;
    setLoading(true);
    setError('');
    try {
      const response = await fetch('/api/mcp/tokens', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ label: label.trim() }),
      });
      const result = await response.json() as { token?: CreatedToken; error?: string };
      if (!response.ok || !result.token?.token || !result.token.id) throw new Error(result.error || 'Не удалось создать подключение.');
      setNewToken(result.token);
      setLabel('');
      await loadTokens();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Ошибка подключения.');
    } finally {
      setLoading(false);
    }
  };

  const revokeToken = async (id: string) => {
    if (revokingId || !window.confirm('Отозвать этот токен? Агент больше не сможет обращаться к планнеру с ним.')) return;
    setRevokingId(id);
    setError('');
    try {
      const response = await fetch(`/api/mcp/tokens/${encodeURIComponent(id)}`, { method: 'DELETE', credentials: 'same-origin' });
      if (!response.ok) throw new Error('Не удалось отозвать подключение.');
      setNewToken((current) => current?.id === id ? null : current);
      await loadTokens();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Ошибка подключения.');
    } finally {
      setRevokingId(null);
    }
  };

  return (
    <section className="card mcp-connections" aria-labelledby="mcp-connections-title">
      <h2 id="mcp-connections-title">AI-подключения (MCP)</h2>
      <McpOAuthInstructions />

      <div className="mcp-panel">
        <h3>Токены для CLI (Bearer)</h3>
        <p>Создавайте отдельный токен для каждого клиента, которому нужен HTTP-заголовок Authorization, например Gemini CLI или Claude Code. Для ChatGPT с OAuth токен не требуется.</p>
        <form className="mcp-create-form" onSubmit={(event) => { event.preventDefault(); void createToken(); }}>
          <div className="form-group mcp-label-field">
            <label htmlFor="mcp-label">Название подключения</label>
            <input id="mcp-label" value={label} placeholder="Например, Claude Code" maxLength={60} onChange={(event) => setLabel(event.target.value)} />
          </div>
          <button className="btn btn-primary" type="submit" disabled={loading || !label.trim() || !!newToken}>
            {loading ? 'Создание…' : 'Создать MCP-токен'}
          </button>
        </form>
        {newToken && <McpSecretPanel key={newToken.id} secret={newToken.token} onDismiss={() => setNewToken(null)} />}

        <details className="mcp-client-note">
          <summary>Подключение Manus</summary>
          <p>Manus поддерживает удалённые MCP URL. Возможность авторизации через OAuth или передачу Bearer-заголовка для этого подключения ещё не подтверждена. Не вставляйте секрет в URL или чат.</p>
        </details>
      </div>

      {error && <p className="settings-message settings-message-error" role="alert">{error}</p>}

      <div className="mcp-panel">
        <h3>Созданные Bearer-токены</h3>
        <p className="mcp-note">Здесь отображаются только названия и статус токенов, а не секретные значения. Разрешения OAuth управляются через подключённый клиент.</p>
        {loadingTokens ? <p role="status">Загрузка токенов…</p> : !tokensLoaded ? (
          <button type="button" className="btn btn-secondary" onClick={() => {
            setLoadingTokens(true);
            setError('');
            void loadTokens().catch((reason: Error) => setError(reason.message)).finally(() => setLoadingTokens(false));
          }}>Повторить загрузку</button>
        ) : tokens.length === 0 ? <p>Пока нет созданных токенов.</p> : (
          <ul className="mcp-token-list">
            {tokens.map((token) => (
              <li className="mcp-token-row" key={token.id}>
                <div className="mcp-token-meta">
                  <div className="mcp-token-title">
                    <strong>{token.label}</strong>
                    <span className={`mcp-token-status ${token.revoked_at ? 'mcp-revoked' : 'mcp-active'}`}>{token.revoked_at ? 'Отозван' : 'Активен'}</span>
                  </div>
                  <small>Создан: {formatDate(token.created_at)}</small>
                  <small>Последнее использование: {token.last_used_at ? formatDate(token.last_used_at) : 'ещё не использовался'}</small>
                </div>
                {!token.revoked_at && <button className="btn btn-danger" type="button" disabled={!!revokingId} onClick={() => void revokeToken(token.id)}>{revokingId === token.id ? 'Отзыв…' : 'Отозвать'}</button>}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
};

export default McpConnections;
