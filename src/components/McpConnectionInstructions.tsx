import React, { useState } from 'react';

export const MCP_ENDPOINT = 'https://art-content-planner-api.plantcare-tami.workers.dev/mcp';
export const TOKEN_PLACEHOLDER = 'YOUR_MCP_TOKEN';

export const mcpCommand = (client: 'gemini' | 'claude', token = TOKEN_PLACEHOLDER): string =>
  client === 'gemini'
    ? `gemini mcp add --transport http --header "Authorization: Bearer ${token}" art-content-planner ${MCP_ENDPOINT}`
    : `claude mcp add --transport http art-content-planner ${MCP_ENDPOINT} --header "Authorization: Bearer ${token}"`;

interface CopyButtonProps {
  label: string;
  value: string;
}

export function McpCopyButton({ label, value }: CopyButtonProps) {
  const [feedback, setFeedback] = useState<'idle' | 'success' | 'error'>('idle');

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setFeedback('success');
    } catch {
      setFeedback('error');
    }
  };

  return (
    <div className="mcp-copy-control">
      <button className="btn btn-secondary" type="button" onClick={() => void copy()}>
        {label}
      </button>
      <span className="mcp-copy-feedback" role="status">
        {feedback === 'success' ? 'Скопировано' : feedback === 'error' ? 'Копирование не удалось. Скопируйте значение вручную.' : ''}
      </span>
    </div>
  );
}

export function McpOAuthInstructions() {
  return (
    <div className="mcp-panel mcp-oauth-panel">
      <h3>ChatGPT и клиенты с OAuth</h3>
      <p>Добавьте пользовательский MCP-сервер. Войдите в свой аккаунт планнера и подтвердите доступ.</p>
      <dl className="mcp-config">
        <div><dt>Подключение</dt><dd>URL-адрес сервера</dd></div>
        <div><dt>Аутентификация</dt><dd>OAuth</dd></div>
      </dl>
      <span className="mcp-field-label" id="mcp-endpoint-label">URL-адрес сервера</span>
      <div className="mcp-value-row">
        <code id="mcp-endpoint" aria-labelledby="mcp-endpoint-label" className="mcp-value mcp-public-url">{MCP_ENDPOINT}</code>
        <McpCopyButton label="Копировать URL" value={MCP_ENDPOINT} />
      </div>
      <p className="mcp-note">MCP-токен и туннель не нужны. Поддержка внешнего клиента зависит от его настроек и разрешений.</p>
    </div>
  );
}

interface SecretPanelProps {
  secret: string;
  onDismiss: () => void;
}

export function McpSecretPanel({ secret, onDismiss }: SecretPanelProps) {
  const [revealed, setRevealed] = useState(false);

  return (
    <div className="mcp-panel mcp-secret-panel" aria-labelledby="mcp-secret-title">
      <h4 id="mcp-secret-title">Новый секретный MCP-токен</h4>
      <p>Скопируйте и сохраните его в безопасном месте. После закрытия показ повторно недоступен. Не передавайте секрет в чатах, скриншотах или URL.</p>
      <div className="mcp-value-row">
        {revealed ? (
          <input className="mcp-value" aria-label="Новый MCP-токен" value={secret} readOnly onFocus={(event) => event.currentTarget.select()} />
        ) : (
          <span className="mcp-value mcp-masked-token" aria-label="Токен скрыт">••••••••••••••••••••••••</span>
        )}
        <div className="mcp-actions">
          <McpCopyButton label="Копировать токен" value={secret} />
          <button type="button" className="btn btn-secondary" aria-pressed={revealed} onClick={() => setRevealed((value) => !value)}>
            {revealed ? 'Скрыть токен' : 'Показать токен'}
          </button>
        </div>
      </div>
      <div className="mcp-command-list">
        {(['gemini', 'claude'] as const).map((client) => (
          <div className="mcp-command" key={client}>
            <div className="mcp-command-heading">
              <h4>{client === 'gemini' ? 'Gemini CLI' : 'Claude Code'}</h4>
              <McpCopyButton label="Копировать команду с токеном" value={mcpCommand(client, secret)} />
            </div>
            <pre><code>{mcpCommand(client)}</code></pre>
          </div>
        ))}
      </div>
      <p className="mcp-note">В примерах вместо секрета используется YOUR_MCP_TOKEN. Кнопки копируют готовые команды; вводите их только в доверенном терминале.</p>
      <button className="btn btn-primary" type="button" onClick={onDismiss}>Готово, скрыть секрет</button>
    </div>
  );
}
