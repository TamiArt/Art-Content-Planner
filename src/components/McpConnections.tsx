import React, { useEffect, useState } from 'react';

interface McpToken {
  id: string;
  label: string;
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
}

const MCP_ENDPOINT = 'https://art-content-planner-api.plantcare-tami.workers.dev/mcp';

const McpConnections: React.FC = () => {
  const [tokens, setTokens] = useState<McpToken[]>([]);
  const [label, setLabel] = useState('My AI assistant');
  const [newToken, setNewToken] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);

  const loadTokens = async () => {
    const response = await fetch('/api/mcp/tokens', { credentials: 'same-origin' });
    if (!response.ok) throw new Error('Не удалось загрузить подключения. Войдите в аккаунт.');
    const result = await response.json() as { tokens: McpToken[] };
    setTokens(result.tokens);
  };

  useEffect(() => {
    void loadTokens().catch((reason: Error) => setError(reason.message));
  }, []);

  const createToken = async () => {
    setLoading(true);
    setError('');
    setNewToken('');
    try {
      const response = await fetch('/api/mcp/tokens', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ label }),
      });
      const result = await response.json() as { token?: { token: string }; error?: string };
      if (!response.ok || !result.token?.token) throw new Error(result.error || 'Не удалось создать подключение.');
      setNewToken(result.token.token);
      await loadTokens();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Ошибка подключения.');
    } finally {
      setLoading(false);
    }
  };

  const revokeToken = async (id: string) => {
    if (!window.confirm('Отозвать это подключение? Агент больше не сможет обращаться к планнеру.')) return;
    setError('');
    try {
      const response = await fetch(`/api/mcp/tokens/${id}`, { method: 'DELETE', credentials: 'same-origin' });
      if (!response.ok) throw new Error('Не удалось отозвать подключение.');
      await loadTokens();
      setNewToken('');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Ошибка подключения.');
    }
  };

  const copy = async (value: string) => {
    await navigator.clipboard.writeText(value);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  return (
    <section className="card">
      <h2>AI-подключения (MCP)</h2>
      <p>Подключите Claude Code, Gemini CLI или Manus к вашему планнеру. Каждый токен имеет доступ только к данным вашего аккаунта. Создавайте отдельный токен для каждого агента. Секрет показывается один раз.</p>
      <div className="form-group">
        <label htmlFor="mcp-label">Название подключения</label>
        <input id="mcp-label" value={label} maxLength={60} onChange={(event) => setLabel(event.target.value)} />
      </div>
      <button className="btn btn-primary" type="button" disabled={loading || !label.trim()} onClick={() => void createToken()}>
        {loading ? 'Создание…' : 'Создать MCP-токен'}
      </button>

      {newToken && (
        <div className="import-warning" role="status">
          <strong>Скопируйте токен сейчас — повторно показать его будет невозможно.</strong>
          <input readOnly value={newToken} aria-label="Новый MCP-токен" />
          <button className="btn btn-secondary" type="button" onClick={() => void copy(newToken)}>
            {copied ? 'Скопировано' : 'Копировать токен'}
          </button>
          <p>Endpoint: <code>{MCP_ENDPOINT}</code></p>
          <p>Gemini CLI:</p>
          <pre><code>{`gemini mcp add --transport http --header "Authorization: Bearer ${newToken}" art-content-planner ${MCP_ENDPOINT}`}</code></pre>
          <p>Claude Code:</p>
          <pre><code>{`claude mcp add --transport http --header "Authorization: Bearer ${newToken}" art-content-planner ${MCP_ENDPOINT}`}</code></pre>
        </div>
      )}

      <div className="import-warning">
        <strong>Manus — требуется подтверждение авторизации</strong>
        <p>Manus документирует добавление custom MCP по URL или импорт JSON, но публичная инструкция не подтверждает настройку HTTP-заголовка Authorization для такого подключения. Этот сервер требует Bearer-токен.</p>
        <p>Не вставляйте токен в URL, prompt или поле API key без подтверждения, что оно передаёт именно HTTP-заголовок Authorization. До проверки безопасного способа авторизации Manus не считается подключённым.</p>
      </div>
      {error && <p className="settings-message settings-message-error" role="alert">{error}</p>}
      <h3>Подключения</h3>
      {tokens.length === 0 ? <p>Пока нет созданных подключений.</p> : (
        <ul>
          {tokens.map((token) => (
            <li key={token.id}>
              <strong>{token.label}</strong> · {token.revoked_at ? 'отозвано' : 'активно'}
              <small>Создано: {new Date(token.created_at).toLocaleString('ru-RU')} · Последнее использование: {token.last_used_at ? new Date(token.last_used_at).toLocaleString('ru-RU') : 'ещё не использовался'}</small>
              {!token.revoked_at && <button className="btn btn-danger" type="button" onClick={() => void revokeToken(token.id)}>Отозвать</button>}
            </li>
          ))}
        </ul>
      )}
      <p><small>Manus поддерживает custom remote MCP URL; настройка Bearer-заголовка требует проверки. Пользовательские MCP-серверы ChatGPT сейчас доступны для Business и Enterprise/Edu; тариф Free не поддерживается. OAuth для этого сервера пока не реализован. Публикация в Instagram напрямую пока не поддерживается.</small></p>
    </section>
  );
};

export default McpConnections;
