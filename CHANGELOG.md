# Changelog

## 1.0.0 (2026-12-18)

First version of the official MCP server of the Obsignus API.

- `timestamp_file` gives a file a qualified electronic time stamp. By default, it computes the SHA-256 hash of the file on the computer and sends only the hash and the file name; with `timestamped_pdf`, it sends a PDF of up to 25 MB, which comes back with the time stamp inside it. The proof bundle is written next to the file, or at `output_path`, and never over an existing file.
- `verify_timestamp` checks a proof bundle as it is, without unzipping it, a time-stamped PDF, an `.asics` envelope or a `.tsr` proof with its file. Only the time-stamp token and the hash of the document are sent, except for a time-stamped PDF, which carries its time stamp inside it.
- `get_quota` returns the balance of the API key.
- The Claude Code plugin, with the skill that tells the assistant how to use the tools, installs from this repository.
