import type { CodexOptions, ThreadOptions } from '@openai/codex-sdk';

export const MCP_SERVER_NAME = 'lighthouse';
export const MCP_BEARER_ENV_VAR = 'LIGHTHOUSE_MCP_SESSION_BEARER';

const DISABLED_FEATURES = [
  'shell_tool',
  'unified_exec',
  'code_mode',
  'code_mode_host',
  'view_image',
  'image_generation',
  'multi_agent',
  'multi_agent_v2',
  'sleep_tool',
  'apps',
  'plugins',
  'browser_use',
  'browser_use_external',
  'computer_use',
  'in_app_browser',
  'goals',
  'hooks',
  'tool_suggest',
  'memories',
  'shell_snapshot',
  'request_permissions_tool',
];

export function codexConfig(mcpUrl: string): NonNullable<CodexOptions['config']> {
  return {
    mcp_servers: {
      [MCP_SERVER_NAME]: { url: mcpUrl, bearer_token_env_var: MCP_BEARER_ENV_VAR },
    },
    features: Object.fromEntries(DISABLED_FEATURES.map((feature) => [feature, false])),
    tools: { web_search: false },
  };
}

export function threadOptions(model: string, workingDirectory: string): ThreadOptions {
  return {
    model,
    workingDirectory,
    skipGitRepoCheck: true,
    sandboxMode: 'read-only',
    approvalPolicy: 'never',
    networkAccessEnabled: false,
    webSearchMode: 'disabled',
  };
}
