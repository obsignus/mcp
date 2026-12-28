import { createRequire } from 'node:module';

import { DEFAULT_BASE_URL, createClient } from './api.js';
import { createServer, serveStdio } from './protocol.js';
import { INSTRUCTIONS, createTools } from './tools.js';

export const { version } = createRequire(import.meta.url)('../package.json');

/**
 * The API key: the "api_key" option of the Claude Code plugin, which its .mcp.json gives as
 * CLAUDE_PLUGIN_OPTION_API_KEY, or else OBSIGNUS_API_KEY. The option goes first: a variable
 * already set on the computer must not replace the key the user gave the plugin.
 */
export function apiKeyOf(env) {
  return (env.CLAUDE_PLUGIN_OPTION_API_KEY ?? '').trim() || (env.OBSIGNUS_API_KEY ?? '').trim();
}

/**
 * Runs the MCP server on the standard streams until the client closes the input.
 *   OBSIGNUS_API_KEY: the API key, required to call a tool
 *   CLAUDE_PLUGIN_OPTION_API_KEY: the same key, under the name the Claude directory wants a plugin to use
 *   OBSIGNUS_API_URL: another root for the API, for the tests
 */
export function main({ env = process.env, input = process.stdin, output = process.stdout } = {}) {
  const apiKey = apiKeyOf(env);
  const api = createClient({
    apiKey,
    baseUrl: env.OBSIGNUS_API_URL || DEFAULT_BASE_URL,
    userAgent: `obsignus-mcp/${version}`,
  });
  const { tools, callTool } = createTools({ api, hasKey: apiKey !== '' });
  const server = createServer({
    info: { name: 'obsignus', title: 'Obsignus', version, websiteUrl: 'https://obsignus.com/api/' },
    instructions: INSTRUCTIONS,
    tools,
    callTool,
  });
  return serveStdio(server, { input, output });
}
