CREATE TABLE IF NOT EXISTS mcp_tokens (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  label TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_used_at TEXT,
  rate_window_started_at TEXT,
  rate_window_count INTEGER NOT NULL DEFAULT 0,
  revoked_at TEXT,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_mcp_tokens_user_id ON mcp_tokens(user_id);
CREATE INDEX IF NOT EXISTS idx_mcp_tokens_active ON mcp_tokens(token_hash, revoked_at);

CREATE TRIGGER IF NOT EXISTS enforce_mcp_active_token_limit
BEFORE INSERT ON mcp_tokens
WHEN (SELECT COUNT(*) FROM mcp_tokens WHERE user_id = NEW.user_id AND revoked_at IS NULL) >= 10
BEGIN
  SELECT RAISE(ABORT, 'maximum active MCP tokens reached');
END;
