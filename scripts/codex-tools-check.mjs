import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { codexConfig, threadOptions } from '../dist/ai/codex-thread-config.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const model = process.env.LIGHTHOUSE_AI_MODEL ?? 'gpt-6.2-sol';
const mcpUrl = process.env.LIGHTHOUSE_AI_MCP_URL ?? 'http://127.0.0.1:8082/internal/mcp';

function flatten(value, path, out) {
  if (value !== null && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) flatten(child, path ? `${path}.${key}` : key, out);
  } else {
    out.push('--config', `${path}=${JSON.stringify(value)}`);
  }
}

function overrides() {
  const out = [];
  flatten(codexConfig(mcpUrl), '', out);
  const options = threadOptions(model, '');
  out.push(
    '--config', `model=${JSON.stringify(options.model)}`,
    '--config', `sandbox_mode=${JSON.stringify(options.sandboxMode)}`,
    '--config', `approval_policy=${JSON.stringify(options.approvalPolicy)}`,
    '--config', `web_search=${JSON.stringify(options.webSearchMode)}`,
  );
  return out;
}

function toolNames(items) {
  const names = [];
  const walk = (tool, namespace) => {
    if (tool.tools) return tool.tools.forEach((child) => walk(child, `${namespace}${tool.name}/`));
    names.push(`${namespace}${tool.name}`);
    for (const nested of (tool.description ?? '').matchAll(/^### `([^`]+)`/gm)) {
      names.push(`${namespace}${tool.name} -> ${nested[1]}`);
    }
  };
  items.filter((item) => item.tools).forEach((item) => item.tools.forEach((tool) => walk(tool, '')));
  return names;
}

const home = mkdtempSync(join(tmpdir(), 'codex-tools-check-'));
try {
  mkdirSync(join(home, 'work'));
  const env = { PATH: process.env.PATH ?? '', HOME: home };
  const result = spawnSync(
    join(root, 'node_modules/.bin/codex'),
    ['debug', 'prompt-input', ...overrides(), 'ping'],
    { cwd: join(home, 'work'), env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
  );
  const json = result.stdout.slice(result.stdout.indexOf('['));
  if (result.status !== 0 || json.length === 0) {
    throw new Error(`codex debug prompt-input failed: ${result.stderr || result.stdout}`);
  }
  console.log(toolNames(JSON.parse(json)).join('\n'));
} finally {
  rmSync(home, { recursive: true, force: true });
}
