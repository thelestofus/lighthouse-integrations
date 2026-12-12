import type { CodexOptions, ThreadOptions } from '@openai/codex-sdk';
import type { ReasoningEffort } from '../platform/config/model-routes.js';
import { readToolNames } from './role-policy.js';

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

export function codexConfig(mcpUrl: string, localChatGpt = false, tools?: readonly string[]): NonNullable<CodexOptions['config']> {
  const features = Object.fromEntries(DISABLED_FEATURES.map((feature) => [feature, false]));
  return {
    ...(localChatGpt ? { forced_login_method: 'chatgpt', project_doc_max_bytes: 0 } : {}),
    mcp_servers: tools?.length === 0 ? {} : {
      [MCP_SERVER_NAME]: {
        url: mcpUrl,
        bearer_token_env_var: MCP_BEARER_ENV_VAR,
        ...(tools || localChatGpt ? { enabled_tools: [...(tools ?? readToolNames)] } : {}),
        ...(localChatGpt ? {
          required: true,
          omit_tools_from: ['deferred', 'code_mode'],
          default_tools_approval_mode: 'approve',
        } : {}),
      },
    },
    features: localChatGpt ? { ...features, code_mode_only: false, skip_host_skill_discovery: true } : features,
    tools: { web_search: false },
  };
}

export function threadOptions(model: string, workingDirectory: string, effort?: ReasoningEffort): ThreadOptions {
  return {
    model,
    ...(effort === undefined ? {} : { modelReasoningEffort: effort }),
    workingDirectory,
    skipGitRepoCheck: true,
    sandboxMode: 'read-only',
    approvalPolicy: 'never',
    networkAccessEnabled: false,
    webSearchMode: 'disabled',
  };
}
