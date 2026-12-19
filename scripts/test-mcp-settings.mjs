import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';

const dir = await mkdtemp(join(tmpdir(), 'acp-mcp-ui-test-'));
try {
  // This is a synthetic secret; never read a real credential in a UI test.
  const result = await build({
    stdin: {
      contents: `
        import React from 'react';
        import { renderToStaticMarkup } from 'react-dom/server';
        import { McpOAuthInstructions, McpSecretPanel, mcpCommand, MCP_ENDPOINT }
          from './src/components/McpConnectionInstructions.tsx';
        export const secret = 'acp_mcp_synthetic_fixture_do_not_use';
        export const oauth = renderToStaticMarkup(<McpOAuthInstructions />);
        export const minted = renderToStaticMarkup(<McpSecretPanel secret={secret} onDismiss={() => {}} />);
        export const gemini = mcpCommand('gemini', secret);
        export const claude = mcpCommand('claude', secret);
        export const endpoint = MCP_ENDPOINT;
      `,
      loader: 'tsx',
      resolveDir: process.cwd(),
    },
    bundle: true, platform: 'node', format: 'cjs', write: false,
  });
  const path = join(dir, 'settings.cjs');
  await writeFile(path, result.outputFiles[0].contents);
  const { oauth, minted, secret, gemini, claude, endpoint } = createRequire(import.meta.url)(path);
  assert.ok(oauth.includes(endpoint), 'public URL is visible before any token is created');
  assert.match(oauth, /OAuth/);
  assert.match(oauth, /MCP-токен и туннель не нужны/);
  assert.match(oauth, /Копировать URL/);
  assert.ok(!minted.includes(secret), 'new secret must not appear in initially rendered markup, including attributes and commands');
  assert.match(minted, /Токен скрыт/);
  assert.match(minted, /aria-pressed="false"/);
  assert.match(minted, /Показать токен/);
  assert.match(minted, /Копировать токен/);
  assert.equal((minted.match(/YOUR_MCP_TOKEN/g) ?? []).length, 3);
  assert.match(minted, /Готово, скрыть секрет/);
  for (const command of [gemini, claude]) {
    assert.ok(command.includes(`Authorization: Bearer ${secret}`));
    assert.ok(command.includes(endpoint));
    assert.ok(!command.includes('YOUR_MCP_TOKEN'));
  }
  console.log('MCP settings: public OAuth URL, masked secret, separate copy actions and safe CLI previews passed.');
} finally {
  await rm(dir, { recursive: true, force: true });
}
