# Obsignus plugin for Claude Code

Give the files of your computer a qualified electronic time stamp from Claude Code, from a qualified trust service provider under the EU eIDAS regulation, and verify time stamps. By default only the hash of a file is sent: the document does not have to leave your computer. A time stamp proves that a file existed, exactly as it is, at a given date and time; it is not a signature.

## What it contains

- **The Obsignus MCP server**, which Claude Code starts on your computer. It is the npm package [`@obsignus/mcp`](https://www.npmjs.com/package/@obsignus/mcp), started with `npx` at the exact version written in the plugin. Claude Code also installs that version with the plugin, from a lockfile that holds its hash. It is plain JavaScript without any dependency, and its source is in [this repository](https://github.com/obsignus/mcp). It reads the file a tool is given and writes the proof bundle next to it, without ever overwriting a file. Its three tools:
  - `timestamp_file` time-stamps a file by its SHA-256 hash, or a PDF itself when you ask for a time-stamped PDF, and writes the proof bundle next to the file. Each time stamp uses one from the balance of your account.
  - `verify_timestamp` checks a proof bundle as it is, a time-stamped PDF, an `.asics` envelope or a `.tsr` proof with its file, for free.
  - `get_quota` returns the balance of your API key, for free.
- **The `obsignus` skill**, which tells Claude when to send only the hash, how to read a verification and what a call costs.

## Setup

1. Install [Node.js](https://nodejs.org) 22 or later.
2. Create an account on [obsignus.com](https://obsignus.com/api/), with your email address only.
3. Create an API key in your dashboard, in the **API** tab (**API keys** once you have one). A key that starts with `obs_test_` makes free test time stamps, which have no value as proof; one that starts with `obs_live_` makes qualified time stamps.
4. Enable the plugin. Claude Code asks for the key and keeps it in the credential store of the system, not in a settings file. To change it later: `/plugin`, **Installed** tab, obsignus, **Configure options**.

Then ask for what you need: “time-stamp devis.pdf”, “time-stamp every invoice in this folder”, “I want devis.pdf back as a time-stamped PDF”, “verify this proof bundle”.

## Who issues the time stamps

The qualified time stamps are issued by Certigna, not by Obsignus. Certigna is a qualified trust service provider under the EU eIDAS regulation, supervised by ANSSI, the French supervisory body, and entered in the [French trusted list](https://eidas.ec.europa.eu/efda/trust-services/browse/eidas/tls/tl/FR) under the registration number VATFR-85481463081. Its qualified time stamps are recognised in all 27 countries of the European Union.

## Data

- The server talks only to `https://api.obsignus.com`, with your API key in the `Authorization` header. By default, it sends only the SHA-256 hash of a file and its name; to verify a time stamp, it sends its token with the hash of the file. They are used to make or check the time stamp and are not kept.
- A file is sent only when you ask for a time-stamped PDF, or when you verify a time-stamped PDF. Obsignus reads it in memory and returns the result in the same response: neither the file nor its hash is written to disk or kept.
- To make a time stamp, Obsignus sends a hash, never the file, to a qualified trust service provider, which keeps a record of its operations under its own legal obligations and receives nothing about your account.
- Obsignus keeps a usage record of each call (date, account, key, mode, operation, file size when a file is sent, result) for 13 months, and technical logs with the IP address for 14 days. The service is hosted by OVHcloud, in France.
- [Privacy policy](https://obsignus.com/privacy/) · [Terms of sale](https://obsignus.com/terms/)

## Support

Read the [documentation](https://obsignus.com/docs/), open an [issue](https://github.com/obsignus/mcp/issues) or write to contact@obsignus.com.

## Licence

MIT.
