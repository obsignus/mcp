# Changelog

## 1.1.1 (2026-12-28)

- The plugin has a lockfile with the hash of the package it starts, as the Claude directory recommends. Claude Code installs that package with the plugin.
- The key set in the Claude Code plugin goes before an `OBSIGNUS_API_KEY` variable already set on the computer.
- The message about a missing or refused key says where to set it in the plugin too.

## 1.1.0 (2026-12-28)

- The three tools declare the format of their answers (`outputSchema`): a client that writes code, or checks what it receives, knows the fields before the first call. The answers themselves do not change.

## 1.0.1 (2026-12-25)

- `verify_timestamp` checks a proof bundle that also holds the file it time-stamps, next to its proof (`devis.pdf` and `devis.pdf.tsr`), such as the examples of the Obsignus website or a folder zipped again with the file. It said that such an archive was not a proof bundle. The hash of the file is computed on the computer, and the file is not sent; `checked.document` says that the file is the one in the bundle. A file given as `document_path` goes first.
- An archive too large to be a proof bundle gets a message that says how to check a bundle kept with a large file.
- File names with accents are read correctly in an archive that does not declare them as UTF-8, such as one made by the Finder of macOS.

## 1.0.0 (2026-12-18)

First version of the official MCP server of the Obsignus API.

- `timestamp_file` gives a file a qualified electronic time stamp. By default, it computes the SHA-256 hash of the file on the computer and sends only the hash and the file name; with `timestamped_pdf`, it sends a PDF of up to 25 MB, which comes back with the time stamp inside it. The proof bundle is written next to the file, or at `output_path`, and never over an existing file.
- `verify_timestamp` checks a proof bundle as it is, without unzipping it, a time-stamped PDF, an `.asics` envelope or a `.tsr` proof with its file. Only the time-stamp token and the hash of the document are sent, except for a time-stamped PDF, which carries its time stamp inside it.
- `get_quota` returns the balance of the API key.
- The Claude Code plugin, with the skill that tells the assistant how to use the tools, installs from this repository.
