// What the npm package, the MCP Registry entry, the Claude Code plugin, the skill and the
// README must agree on.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import { test } from 'node:test';

import { namedTools, readmeTools } from '../scripts/names.mjs';
import { INSTRUCTIONS, TOOLS } from '../src/tools.js';

const require = createRequire(import.meta.url);
const pkg = require('../package.json');
const entry = require('../server.json');
const plugin = require('../plugin/.claude-plugin/plugin.json');
const marketplace = require('../.claude-plugin/marketplace.json');
const pluginServers = require('../plugin/.mcp.json');
const pluginPackage = require('../plugin/package.json');
const pluginLock = require('../plugin/package-lock.json');

const read = (file) => fs.readFile(new URL(`../${file}`, import.meta.url), 'utf8');
const SKILL = 'plugin/skills/obsignus/SKILL.md';
// Every text a user or a model reads.
const TEXTS = ['README.md', 'CHANGELOG.md', 'plugin/README.md', SKILL];
// The Claude directory refuses a plugin that does not name who holds the licence for the time
// stamps: this section of the plugin README names it, and no other text does.
const ISSUER = /^## Who issues the time stamps\n[\s\S]*?(?=^## )/m;

test('the registry entry describes this package, at this version', () => {
  const [npm] = entry.packages;
  assert.equal(entry.packages.length, 1);
  assert.equal(npm.registryType, 'npm');
  assert.equal(npm.identifier, pkg.name);
  assert.equal(npm.version, pkg.version);
  assert.equal(entry.version, pkg.version);
  // The registry checks the ownership of the package through this name.
  assert.equal(entry.name, pkg.mcpName);
});

test('the registry entry fits the limits of the registry schema', () => {
  assert.match(entry.name, /^[a-zA-Z0-9.-]+\/[a-zA-Z0-9._-]+$/);
  assert.ok(entry.description.length <= 100, `description is ${entry.description.length} characters long`);
  assert.ok(entry.title.length <= 100);
  const [npm] = entry.packages;
  assert.deepEqual(npm.environmentVariables.map((variable) => variable.name), ['OBSIGNUS_API_KEY']);
  assert.equal(npm.environmentVariables[0].isSecret, true);
});

test('the changelog has a section for this version, and the package ships what it runs', async () => {
  assert.match(await read('CHANGELOG.md'), new RegExp(`^## ${pkg.version.replaceAll('.', '\\.')} \\(\\d{4}-\\d{2}-\\d{2}\\)$`, 'm'));
  assert.deepEqual(pkg.files, ['bin', 'src']);
  assert.equal(pkg.bin['obsignus-mcp'], 'bin/obsignus-mcp.js');
  assert.equal(pkg.dependencies, undefined);
});

test('the plugin is at the version of the package, and the marketplace of this repository lists it', () => {
  assert.equal(plugin.version, pkg.version);
  assert.equal(marketplace.plugins.length, 1);
  const [listed] = marketplace.plugins;
  assert.equal(listed.name, plugin.name);
  assert.equal(listed.source, './plugin');
  // Claude Code reads the version of plugin.json first: it is written there only.
  assert.equal(listed.version, undefined);
});

test('the plugin starts this package at this version, with the API key of its option', () => {
  const server = pluginServers.mcpServers.obsignus;
  // The Claude directory asks for the exact version of a package that npx runs.
  assert.deepEqual([server.command, ...server.args], ['npx', '-y', `${pkg.name}@${pkg.version}`]);
  // The only variable name the directory accepts for the api_key option.
  assert.deepEqual(server.env, { CLAUDE_PLUGIN_OPTION_API_KEY: '${user_config.api_key}' });
  // Sensitive: the key goes to the credential store of the system, not to a settings file.
  assert.equal(plugin.userConfig.api_key.sensitive, true);
});

// scripts/plugin-lock.mjs writes both files. The Publish workflow checks the hash itself, against the
// package it is about to publish.
test('the lockfile of the plugin locks this package alone, from the npm registry', () => {
  const dependencies = { [pkg.name]: pkg.version };
  assert.deepEqual(pluginPackage, { dependencies });
  assert.equal(pluginLock.lockfileVersion, 3);
  const { '': root, [`node_modules/${pkg.name}`]: locked, ...others } = pluginLock.packages;
  assert.deepEqual(root, { dependencies });
  assert.deepEqual(others, {});
  assert.equal(locked.version, pkg.version);
  assert.equal(locked.resolved, `https://registry.npmjs.org/@obsignus/mcp/-/mcp-${pkg.version}.tgz`);
  assert.match(locked.integrity, /^sha512-[A-Za-z0-9+/]{86}==$/);
});

test('the README and the skill name the tools of the server, and no other', async () => {
  const tools = TOOLS.map((tool) => tool.name);
  assert.deepEqual(readmeTools(await read('README.md')), tools);
  assert.deepEqual(namedTools(await read(SKILL)), tools);
  for (const file of TEXTS) {
    const named = [...(await read(file)).matchAll(/`([a-z]+(?:_[a-z]+)+)`/g)].map((match) => match[1]);
    const fields = ['input_path', 'document_path', 'output_path', 'timestamped_pdf', 'digest_mismatch', 'signature_invalid'];
    assert.deepEqual(named.filter((name) => !tools.includes(name) && !fields.includes(name)), [], file);
  }
});

test('the skill has the front matter the Agent Skills format asks for', async () => {
  const skill = await read(SKILL);
  const [, frontMatter] = skill.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/);
  const field = (name) => frontMatter.match(new RegExp(`^${name}: (.+)$`, 'm'))?.[1].trim();
  // The name is the one of the folder of the skill.
  assert.equal(field('name'), 'obsignus');
  assert.ok(field('description').length <= 1024, `description is ${field('description').length} characters long`);
  assert.ok(field('compatibility').length <= 500);
  // Next to a lockfile, the Claude directory refuses a skill that pre-approves the tools of the server.
  assert.equal(field('allowed-tools'), undefined);
});

// The Claude directory shows the README of the plugin on the listing, and refuses a plugin whose text
// adds a server the plugin does not declare: the installation by hand stays in the README of the repository.
test('the texts of the plugin install nothing, and its README links to what the listing shows', async () => {
  const readme = await read('plugin/README.md');
  for (const text of [readme, await read(SKILL)]) {
    assert.doesNotMatch(text, /mcp add|npx -y|npm install|marketplace add|mcpServers|#installation|OBSIGNUS_API_KEY/);
  }
  for (const link of ['privacy/', 'terms/', 'docs/']) {
    assert.ok(readme.includes(`https://obsignus.com/${link}`), `the README does not link to ${link}`);
  }
});

test('the README of the plugin names who issues the time stamps', async () => {
  const [section = ''] = (await read('plugin/README.md')).match(ISSUER) ?? [];
  for (const fact of ['Certigna', 'ANSSI', 'VATFR-85481463081', 'all 27 countries of the European Union']) assert.ok(section.includes(fact), fact);
});

test('the texts keep to what Obsignus says of itself', async () => {
  const texts = [
    INSTRUCTIONS,
    JSON.stringify(TOOLS),
    pkg.description,
    entry.description,
    plugin.description,
    JSON.stringify(plugin.userConfig),
    marketplace.description,
    marketplace.plugins[0].description,
    ...(await Promise.all(TEXTS.map(read))).map((text) => text.replace(ISSUER, '')),
  ];
  for (const text of texts) {
    // No price, no seal, and the provider is not named.
    assert.doesNotMatch(text, /€|\bEUR\b|\$\s?\d|\bseal|Certigna/i, text.slice(0, 80));
    // English as the site writes it: no straight ellipsis, no em dash.
    assert.doesNotMatch(text, /\.\.\.|—/, text.slice(0, 80));
  }
  assert.match(INSTRUCTIONS, /qualified trust service provider under the EU eIDAS regulation/);
  assert.match(INSTRUCTIONS, /the document does not have to leave this computer/);
  assert.match(INSTRUCTIONS, /A time stamp is not a signature/);
});
