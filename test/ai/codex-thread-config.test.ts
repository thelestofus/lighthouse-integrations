import { describe, expect, it } from 'vitest';
import { codexConfig, MCP_BEARER_ENV_VAR, MCP_SERVER_NAME } from '../../src/ai/codex-thread-config.js';

describe('codex thread config', () => {
  const config = codexConfig('http://127.0.0.1:8082/internal/mcp');

  it('passes the bearer by environment variable and never by value', () => {
    expect(config.mcp_servers).toEqual({
      [MCP_SERVER_NAME]: { url: 'http://127.0.0.1:8082/internal/mcp', bearer_token_env_var: MCP_BEARER_ENV_VAR },
    });
  });

  it('turns off every feature that executes commands, edits files or reads the file system', () => {
    expect(config.features).toMatchObject({
      shell_tool: false,
      unified_exec: false,
      code_mode: false,
      code_mode_host: false,
      view_image: false,
      multi_agent: false,
      multi_agent_v2: false,
      plugins: false,
      apps: false,
    });
    expect(Object.values(config.features as Record<string, boolean>).every((enabled) => !enabled)).toBe(true);
  });
});
