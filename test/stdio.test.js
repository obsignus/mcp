// The real binary, started as an MCP client starts it.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import { test } from 'node:test';

import { BIN, fakeApi, startServer, workspace } from './helpers.js';

const { version } = createRequire(import.meta.url)('../package.json');

const META = {
  'io.modelcontextprotocol/protocolVersion': '2026-07-28',
  'io.modelcontextprotocol/clientCapabilities': {},
  'io.modelcontextprotocol/clientInfo': { name: 'test', version: '1.0.0' },
};

test('handshake, tool list and a clean exit when the input closes', { timeout: 20_000 }, async (t) => {
  const server = startServer(t);
  server.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' } } });
  const init = JSON.parse(await server.line());
  assert.equal(init.result.protocolVersion, '2025-11-25');
  assert.deepEqual(init.result.serverInfo, { name: 'obsignus', title: 'Obsignus', version, websiteUrl: 'https://obsignus.com/api/' });
  assert.match(init.result.instructions, /the document does not have to leave this computer/);

  server.send({ jsonrpc: '2.0', method: 'notifications/initialized' });
  server.send({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
  const list = JSON.parse(await server.line());
  assert.equal(list.id, 2);
  assert.deepEqual(list.result.tools.map((tool) => tool.name), ['timestamp_file', 'verify_timestamp', 'get_quota']);
  for (const tool of list.result.tools) {
    assert.equal(typeof tool.title, 'string');
    assert.equal(tool.annotations.title, tool.title);
    assert.equal(typeof tool.annotations.readOnlyHint, 'boolean');
    assert.equal(tool.inputSchema.type, 'object');
    assert.equal(tool.inputSchema.additionalProperties, false);
    assert.equal(tool.outputSchema.type, 'object');
  }
  assert.equal(await server.stop(), 0);
});

test('2026-07-28 without a handshake: discover, then a call that time-stamps a file by its hash', { timeout: 20_000 }, async (t) => {
  const api = await fakeApi();
  const files = await workspace({ 'devis.pdf': 'Quote 2026-117' });
  t.after(async () => { await api.close(); await files.cleanup(); });
  const server = startServer(t, { OBSIGNUS_API_KEY: 'obs_live_test', OBSIGNUS_API_URL: api.url });

  server.send({ jsonrpc: '2.0', id: 'd', method: 'server/discover', params: { _meta: META } });
  const discover = JSON.parse(await server.line());
  assert.equal(discover.result.resultType, 'complete');
  assert.equal(discover.result.supportedVersions[0], '2026-07-28');

  server.send({ jsonrpc: '2.0', id: 'c', method: 'tools/call', params: { name: 'timestamp_file', arguments: { input_path: files.file('devis.pdf') }, _meta: META } });
  const called = JSON.parse(await server.line());
  assert.equal(called.result.resultType, 'complete');
  assert.equal(called.result.structuredContent.output_path, files.file('obsignus-ts_0123456789abcdef0123.zip'));
  assert.equal(called.result.structuredContent.sent, 'hash');
  assert.deepEqual(api.calls[0].fields, { sha256: createHash('sha256').update('Quote 2026-117').digest('hex'), filename: 'devis.pdf' });
  assert.equal(api.calls[0].headers['user-agent'], `obsignus-mcp/${version}`);
  assert.equal(api.calls[0].headers.authorization, 'Bearer obs_live_test');
  assert.equal(await server.stop(), 0);
});

test('the key of the plugin option is used, before OBSIGNUS_API_KEY, unless it is blank', { timeout: 20_000 }, async (t) => {
  const api = await fakeApi();
  t.after(() => api.close());
  const cases = [
    [{ CLAUDE_PLUGIN_OPTION_API_KEY: ' obs_test_option ' }, 'obs_test_option'],
    [{ CLAUDE_PLUGIN_OPTION_API_KEY: 'obs_test_option', OBSIGNUS_API_KEY: 'obs_test_variable' }, 'obs_test_option'],
    [{ CLAUDE_PLUGIN_OPTION_API_KEY: '  ', OBSIGNUS_API_KEY: 'obs_test_variable' }, 'obs_test_variable'],
  ];
  for (const [env, key] of cases) {
    const server = startServer(t, { ...env, OBSIGNUS_API_URL: api.url });
    server.send({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_quota', arguments: {} } });
    assert.equal(JSON.parse(await server.line()).result.isError, undefined);
    assert.equal(api.calls.at(-1).headers.authorization, `Bearer ${key}`);
    assert.equal(await server.stop(), 0);
  }
  assert.equal(api.calls.length, cases.length);
});

test('a line that is not JSON gets a parse error and the server keeps going', { timeout: 20_000 }, async (t) => {
  const server = startServer(t);
  server.send('{"jsonrpc": ');
  server.send({ jsonrpc: '2.0', id: 1, method: 'ping' });
  assert.deepEqual(JSON.parse(await server.line()), { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error: the line is not valid JSON' } });
  assert.deepEqual(JSON.parse(await server.line()), { jsonrpc: '2.0', id: 1, result: {} });
  assert.equal(await server.stop(), 0);
});

test('without an API key, or with a blank one, a call says how to set the key and the API is not called', { timeout: 20_000 }, async (t) => {
  const api = await fakeApi();
  t.after(() => api.close());
  for (const key of ['', '   ']) {
    const server = startServer(t, { CLAUDE_PLUGIN_OPTION_API_KEY: key, OBSIGNUS_API_KEY: key, OBSIGNUS_API_URL: api.url });
    server.send({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_quota', arguments: {} } });
    const { result } = JSON.parse(await server.line());
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /^No Obsignus API key\. Set the “Obsignus API key” option .* or the OBSIGNUS_API_KEY environment variable/);
    assert.match(result.content[0].text, /obsignus\.com\/dashboard\/, in the API tab/);
    assert.equal(await server.stop(), 0);
  }
  assert.equal(api.calls.length, 0);
});

test('closing the input while a time stamp runs stops the server, and leaves nothing behind', { timeout: 20_000 }, async (t) => {
  let release;
  const api = await fakeApi((call) => (call.method === 'POST' ? new Promise((resolve) => { release = () => resolve({ status: 500, body: {} }); }) : undefined));
  const files = await workspace({ 'devis.pdf': 'Quote 2026-117' });
  t.after(async () => { release?.(); await api.close(); await files.cleanup(); });
  const server = startServer(t, { OBSIGNUS_API_KEY: 'obs_live_test', OBSIGNUS_API_URL: api.url });

  server.send({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'timestamp_file', arguments: { input_path: files.file('devis.pdf'), output_path: files.file('proof.zip') } } });
  while (api.calls.length === 0) await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(await server.stop(), 0);
  // The file reserved for the bundle does not stay behind.
  assert.deepEqual(await fs.readdir(files.dir), ['devis.pdf']);
});

test('a cancelled call gets no response, and the next request is answered', { timeout: 20_000 }, async (t) => {
  let release;
  const api = await fakeApi((call) => (call.method === 'POST' ? new Promise((resolve) => { release = () => resolve({ status: 500, body: {} }); }) : undefined));
  const files = await workspace({ 'devis.pdf': 'Quote 2026-117' });
  t.after(async () => { release?.(); await api.close(); await files.cleanup(); });
  const server = startServer(t, { OBSIGNUS_API_KEY: 'obs_live_test', OBSIGNUS_API_URL: api.url });

  server.send({ jsonrpc: '2.0', id: 'slow', method: 'tools/call', params: { name: 'timestamp_file', arguments: { input_path: files.file('devis.pdf'), output_path: files.file('proof.zip') } } });
  while (api.calls.length === 0) await new Promise((resolve) => setTimeout(resolve, 20));
  server.send({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 'slow', reason: 'test' } });
  server.send({ jsonrpc: '2.0', id: 'next', method: 'ping' });
  assert.deepEqual(JSON.parse(await server.line()), { jsonrpc: '2.0', id: 'next', result: {} });
  assert.equal(await server.stop(), 0);
  // Once the server is done, the file reserved for the bundle is gone.
  assert.deepEqual(await fs.readdir(files.dir), ['devis.pdf']);
});

test('--version and --help print and exit', () => {
  assert.equal(execFileSync(process.execPath, [BIN, '--version'], { encoding: 'utf8' }).trim(), version);
  assert.match(execFileSync(process.execPath, [BIN, '--help'], { encoding: 'utf8' }), /OBSIGNUS_API_KEY/);
});
