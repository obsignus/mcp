# Obsignus plugin for Claude Code

Give the files of your computer a qualified electronic time stamp from Claude Code, from a qualified trust service provider under the EU eIDAS regulation, and verify time stamps. By default only the hash of a file is sent: the document does not have to leave your computer. A time stamp proves that a file existed, exactly as it is, at a given date and time; it is not a signature.

## What it contains

- **The Obsignus MCP server**, the npm package `@obsignus/mcp`, which Claude Code starts on your computer with `npx`. It needs Node.js 22 or later. Its three tools:
  - `timestamp_file` time-stamps a file by its SHA-256 hash, or a PDF itself when you ask for a time-stamped PDF, and writes the proof bundle next to the file. Each time stamp uses one from the balance of your account.
  - `verify_timestamp` checks a proof bundle as it is, a time-stamped PDF, an `.asics` envelope or a `.tsr` proof with its file, for free.
  - `get_quota` returns the balance of your API key, for free.
- **The `obsignus` skill**, which tells Claude when to send only the hash, how to read a verification and what a call costs.

## Setup

1. Create an account on [obsignus.com](https://obsignus.com/api/), with your email address only.
2. Create an API key in your dashboard, in the **API** tab (**API keys** once you have one). A key that starts with `obs_test_` makes free test time stamps, which have no value as proof; one that starts with `obs_live_` makes qualified time stamps.
3. Enable the plugin. Claude Code asks for the key and keeps it in the credential store of the system, not in a settings file. To change it later: `/plugin`, **Installed** tab, obsignus, **Configure options**.

## Data

- By default, only the SHA-256 hash of a file and its name are sent to `https://api.obsignus.com`, with your API key in the `Authorization` header. They are used to obtain the time-stamp token and are not kept.
- A file is sent only when you ask for a time-stamped PDF, or when you verify a time-stamped PDF. Obsignus reads it in memory and returns the result in the same response: neither the file nor its hash is written to disk or kept.
- Obsignus keeps a usage record of each call (date, account, key, mode, operation, file size when a file is sent, result) for 13 months. The service is hosted by OVHcloud, in France.
- [Privacy policy](https://obsignus.com/privacy/) · [Terms of sale](https://obsignus.com/terms/)

## Support

Open an [issue](https://github.com/obsignus/mcp/issues) or write to contact@obsignus.com.

## Licence

MIT.
