# @obsignus/mcp

[![Obsignus MCP server on Glama](https://glama.ai/mcp/servers/obsignus/mcp/badges/score.svg)](https://glama.ai/mcp/servers/obsignus/mcp)

Official [Model Context Protocol](https://modelcontextprotocol.io) server of the [Obsignus API](https://obsignus.com/api/). Your AI assistant gives the files of your computer a qualified electronic time stamp, from a qualified trust service provider under the EU eIDAS regulation, and verifies time stamps. By default only the SHA-256 hash of a file is sent: the document does not have to leave your computer.

A time stamp proves that a file existed, exactly as it is, at a given date and time. It is not a signature: it does not say who wrote or approved the file.

[Installation](#installation) · [Tools](#tools) · [How it behaves](#how-it-behaves) · [Development](#development)

## Installation

1. Create an account on [obsignus.com](https://obsignus.com/api/): an email address is all it takes, with no password and no card.
2. Create an API key in your [dashboard](https://obsignus.com/dashboard/), in the **API** tab (**API keys** once you have one). A test key, which starts with `obs_test_`, is free: it makes up to 50 test time stamps a day, which have no value as proof. A live key, which starts with `obs_live_`, makes qualified time stamps, taken from the packs of your account. Obsignus shows a key only once, when it is created.
3. Add the server to your MCP client, with the key in the `OBSIGNUS_API_KEY` environment variable. It needs [Node.js](https://nodejs.org) 22 or later.

In Claude Code:

```bash
claude mcp add --env OBSIGNUS_API_KEY=obs_live_YOUR_KEY --transport stdio obsignus -- npx -y @obsignus/mcp
```

On Windows, put `cmd /c` before `npx`.

In Claude Desktop, Cursor and the other clients configured with a JSON file:

```json
{
  "mcpServers": {
    "obsignus": {
      "command": "npx",
      "args": ["-y", "@obsignus/mcp"],
      "env": { "OBSIGNUS_API_KEY": "obs_live_YOUR_KEY" }
    }
  }
}
```

Or, in Claude Code, install the plugin: the same server, with a skill that tells the assistant when to send only the hash, how to verify a proof bundle and what a call costs.

```
/plugin marketplace add obsignus/mcp
/plugin install obsignus@obsignus
```

Claude Code asks for the API key when the plugin is enabled, and keeps it in the credential store of the system, not in a settings file. To set it later, run `/plugin configure obsignus@obsignus`, or open `/plugin`, **Installed** tab, obsignus, **Configure options**. Install the plugin or add the server by hand, not both: they start the same server.

For another agent that loads `SKILL.md` skills, add the server as above and take the skill alone: [`plugin/skills/obsignus/SKILL.md`](plugin/skills/obsignus/SKILL.md) in this repository.

Then ask for what you need: “time-stamp devis.pdf”, “time-stamp every invoice in this folder”, “I want devis.pdf back as a time-stamped PDF”, “verify this proof bundle”.

## Tools

| Tool | What it does |
|---|---|
| `timestamp_file` | Time-stamps a file of any type and size by its SHA-256 hash, and writes the proof bundle next to it. With `timestamped_pdf`, sends a PDF of up to 25 MB instead, which comes back with the time stamp inside it |
| `verify_timestamp` | Checks a proof bundle as it is, without unzipping it, a time-stamped PDF, an `.asics` envelope or a `.tsr` proof with its file: whether the file is unchanged, since when, and whether the time stamp is qualified |
| `get_quota` | The time stamps the API key may still make, and until when; for a test key, the test time stamps made today |

Each tool declares the fields of its answer in its `outputSchema`, for a client that writes code or checks what it receives.

## How it behaves

- **Only the hash leaves your computer, by default.** `timestamp_file` computes the SHA-256 hash of the file on your computer and sends the hash and the file name. A file of any type and size is time-stamped this way, and the file itself never travels. It is sent only with `timestamped_pdf`, for a PDF that should carry its time stamp inside it: Obsignus reads it in memory and does not keep it.
- **The proof bundle.** The result is a ZIP file, `obsignus-ts_<id>.zip`, written next to the file or at `output_path`. For `devis.pdf`, it holds `devis.pdf.tsr`, the time-stamp token of the hash (or `devis-timestamped.pdf` with `timestamped_pdf`), with `timestamp.tsr`, `certificates.pem`, `SHA256SUMS`, `attestation.txt` and `journal.json`. Keep the bundle with the file: together, they prove that the file existed at that date and time. The file itself is left unchanged.
- **Verifying.** `verify_timestamp` takes the bundle as it is. A bundle of a hash, or a `.tsr` proof, also needs the file it time-stamps: only its hash is sent, with the token. When the bundle also holds that file, next to its proof, nothing else is needed: its hash is computed on your computer. If you give the file separately, that is the one checked. A time-stamped PDF carries its time stamp inside it, so it is sent itself. An `.asics` envelope is opened on your computer, and only its token and the hash of the file inside are sent.
- **Nothing is overwritten.** When the name of the bundle is taken, the server writes `obsignus-ts_<id> (2).zip`. The assistant can choose the place with `output_path`; if a file is already there, or if the folder cannot be written, the tool refuses before anything is time-stamped.
- **Quota.** Each time stamp uses one from the balance of your API key. A refused call and a failure on the side of Obsignus count for nothing. Verifying and `get_quota` are free.
- **Test keys.** A test key makes free test time stamps, up to 50 a day. The result says so: they have no value as proof.
- **Rate limit.** When the API asks to slow down, the server waits for the delay it gives and tries again, twice at most and only for delays of 30 seconds or less; otherwise the assistant gets the delay to wait. A time stamp that failed is never sent again on its own: the assistant decides.
- **Errors.** A refusal comes back to the assistant as a sentence it can act on: the file to give with a proof, the balance used up, the key to set. A cancelled call leaves no file behind.
- **Without a key.** The server starts and lists its tools; a call explains where to set it.

Every request carries `User-Agent: obsignus-mcp/<version>`.

## Development

The server has no dependency: Node.js runs the sources as they are. It talks to its client over stdio and serves both eras of the protocol from the same process: revision 2026-07-28, where each request carries its protocol version, and the earlier revisions (2025-11-25 down to 2024-11-05), which start with an `initialize` handshake.

```bash
npm test
```

runs the tests against a fake Obsignus API on a local port: no key and no network are needed.

### Plugin

`plugin/` holds the Claude Code plugin: its manifest, the `.mcp.json` that starts the published package with `npx`, at the version of this repository, a `package.json` and a `package-lock.json` that lock this package, the skill, `plugin/skills/obsignus/SKILL.md`, and `plugin/README.md`, the text of the listing in the Claude directory. `.claude-plugin/marketplace.json` is the catalogue that lets Claude Code install the plugin from this repository. Neither is part of the npm package. `npm test` checks that the plugin starts the package at its version and locks it, that the README and the skill name the tools the server has, and that the texts of the plugin install nothing.

The Claude directory sets three rules for `plugin/`. `.mcp.json` names an exact version of the package. The API key goes to the server as `CLAUDE_PLUGIN_OPTION_API_KEY`, which the server reads before `OBSIGNUS_API_KEY`. The README and the skill name no server that the plugin does not declare, so the installation by hand is described only in this file. The directory also recommends the lockfile, and asks for one before it gives its Verified badge: Claude Code installs the locked package with the plugin, and `npx` starts the same version. Next to a lockfile, a skill may not pre-approve the tools of the server in `allowed-tools`. The root of the repository has no lockfile: the package has no dependency, and the directory warns about one above `plugin/`.

```bash
claude plugin validate . --strict
claude --plugin-dir ./plugin
```

check the manifests, then start a session with the plugin loaded from the folder, without installing it. The server only starts once the version in `.mcp.json` is on npm. `plugin/.claude-plugin/icon.png` is the icon of the listing in the Claude directory: the directory takes it the first time the plugin is submitted, and a later change does not reach the listing. A user gets a change of the plugin or of the skill when the version changes: it ships with a release.

### Releasing

1. Set the version in `package.json`, `server.json`, `plugin/.claude-plugin/plugin.json` and `plugin/.mcp.json`, and date its section in `CHANGELOG.md`.
2. Run `node scripts/plugin-lock.mjs`, then `npm test`. The script writes the lockfile of the plugin, with the hash of the package about to be published: run it again after any change to a file of the package, this one included.
3. Commit, then push a tag named after the version, by its ref and without `main`: `git push origin refs/tags/1.2.3`. The **Publish** workflow checks the hash, publishes the package to npm through Trusted Publishing, with a provenance statement, then creates the GitHub release of the tag from its section of `CHANGELOG.md`. Push `main` a few minutes later, once npm serves the version, since the plugin on `main` installs and starts it.
4. Publish the entry of the [MCP Registry](https://registry.modelcontextprotocol.io): `mcp-publisher login http --domain obsignus.com`, then `mcp-publisher publish`. The name `com.obsignus/obsignus` is proved by the public key served at `https://obsignus.com/.well-known/mcp-registry-auth`.
5. The [Claude directory](https://claude.ai/directory/manage) finds the new commit of `main` by itself, within about 6 hours, and checks it: look at the result on the page of the plugin.

## Resources

- [Obsignus API documentation](https://obsignus.com/docs/)
- [Verify a time stamp in the browser](https://obsignus.com/verify/)
- [Model Context Protocol specification](https://modelcontextprotocol.io/specification/2026-07-28)
- [Obsignus privacy policy](https://obsignus.com/privacy/)
- [Obsignus terms of sale](https://obsignus.com/terms/)

## Support

Open an [issue](https://github.com/obsignus/mcp/issues) or write to contact@obsignus.com.

## Licence

MIT, see [LICENSE](LICENSE).
