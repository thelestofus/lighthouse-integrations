import { describe, expect, it } from 'vitest';
import { codexConfig, MCP_BEARER_ENV_VAR, MCP_SERVER_NAME } from '../../src/ai/codex-thread-config.js';

describe('codex thread config', () => {
  const config = codexConfig('http://127.0.0.1:8082/internal/mcp');

  it('passes the bearer by environment variable and never by value', () => {
    expect(config.mcp_servers).toEqual({
      [MCP_SERVER_NAME]: { url: 'http://127.0.0.1:8082/internal/mcp', bearer_token_env_var: MCP_BEARER_ENV_VAR },
    });
  });

  it('exposes only the read-only analytics tools directly for local ChatGPT', () => {
    const local = codexConfig('http://127.0.0.1:8083/internal/mcp', true);
    expect(local.mcp_servers).toEqual({
      [MCP_SERVER_NAME]: {
        url: 'http://127.0.0.1:8083/internal/mcp',
        bearer_token_env_var: MCP_BEARER_ENV_VAR,
        required: true,
        enabled_tools: ['list_views', 'describe_view', 'run_sql', 'build_chart', 'build_report', 'get_evidence'],
        omit_tools_from: ['deferred', 'code_mode'],
        default_tools_approval_mode: 'approve',
      },
    });
    expect(local.forced_login_method).toBe('chatgpt');
    expect(local.features).toMatchObject({ ...config.features as Record<string, boolean>, code_mode_only: false });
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
