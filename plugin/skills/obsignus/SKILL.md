---
name: obsignus
description: Time-stamp the files of the user's computer, and verify time stamps, with the Obsignus tools. Use when the user asks to time-stamp a file, to prove that a file existed at a given date (a quote, a contract, an invoice, a design, a manuscript, source code, a photo), to get a time-stamped PDF, or to check an Obsignus proof bundle, a time-stamped PDF, an .asics envelope or a .tsr proof, for one file or for a whole folder.
license: MIT
compatibility: Needs the Obsignus MCP server (npm package @obsignus/mcp, Node.js 22 or later) and an Obsignus API key.
---

# Obsignus

The Obsignus tools give the files of the user's computer a qualified electronic time stamp, from a qualified trust service provider under the EU eIDAS regulation, and verify time stamps. This skill tells which tool to call, what each call sends and what it costs.

## What a time stamp is

- It proves that a file existed, exactly as it is, at the date and time of the call. Any later change to the file, even of one byte, shows when it is verified. Its date is legally recognised throughout the European Union.
- It is not a signature: it does not say who wrote, sent or approved the file. When the user asks to sign a document, say so, and never present a time stamp as a signature.

## Before the first call

- **Only the hash is sent, by default.** `timestamp_file` computes the SHA-256 hash of the file on the computer and sends only the hash and the file name: the document does not have to leave the computer, whatever its type and size. There is no need to warn the user that the file will be uploaded: it is not. The file name is sent, and written in the proof bundle.
- **The file is sent only for a time-stamped PDF.** Pass `timestamped_pdf: true` only when the user asks for the PDF itself to carry the time stamp: “a time-stamped PDF”, “the PDF with the time stamp inside”. The PDF, of up to 25 MB, is then uploaded to Obsignus, which reads it in memory and does not keep it.
- **Each time stamp counts.** A call that returns a proof bundle uses one time stamp from the balance of the API key. A refused call and a failure on the side of Obsignus are not counted. `verify_timestamp` and `get_quota` are free.
- **Test keys.** With a key that starts with `obs_test_`, time stamps are free test time stamps, up to 50 a day, with no value as proof: the result has `"test": true`. Tell the user, so that a test proof is never kept as a real one.
- **Give absolute paths.** A relative path is read from the working directory of the server, which may not be the folder the user is in. `~` is the home folder.
- **No Obsignus tool in the list** means the MCP server is not installed: point the user to https://github.com/obsignus/mcp#installation.

## The three tools

| Tool | Use it to | To know |
|---|---|---|
| `timestamp_file` | Time-stamp a file | By its hash, unless the user asks for a time-stamped PDF. `language` sets the language of the attestation in the bundle, `en` or `fr`; by default, the language of the Obsignus account |
| `verify_timestamp` | Check a time stamp | `input_path` is the proof bundle as it is, a time-stamped PDF, an `.asics` envelope or a `.tsr` proof. `document_path` is the file they time-stamp, for a bundle of a hash or a `.tsr` proof, unless the bundle holds it |
| `get_quota` | Know what is left | The time stamps left and their expiry, or for a test key the test time stamps made today |

## Results

- `timestamp_file` returns `output_path`, the proof bundle: a ZIP file written next to the file. Tell the user where it is, and to keep it with the file. The file itself is left unchanged.
- The result also gives the `time` of the time stamp, in UTC: give it in the time zone of the user too. `sent` says what left the computer, `hash` or `file`.
- The file must stay exactly as it is: an edited file no longer matches its proof. To time-stamp a new version, call `timestamp_file` again: each version gets its own bundle.
- With `timestamped_pdf`, the result may have `format: "asics"` and a note: Obsignus could not put the time stamp inside that PDF, and the bundle holds an `.asics` envelope that keeps the PDF unchanged with its token. Tell the user.
- Nothing is overwritten. A bundle name that is taken becomes `obsignus-ts_<id> (2).zip`, and an `output_path` that exists is refused before anything is time-stamped.

## Verifying

- Give the proof bundle as it is: there is no need to unzip it.
- A bundle of a hash, the default, and a `.tsr` proof need the file they time-stamp, as `document_path`: only its hash is sent. Without it, the refusal names the file, and points to the one next to the bundle when there is one: use it when it is the file the user means.
- A bundle may also hold the file, next to its proof: `document_path` is not needed, and `checked.document` says “in the bundle”. The result is about that copy: to check another one, give it as `document_path`.
- `verdict` is `intact` when the file is the one time-stamped, unchanged; `invalid` when it changed since, or is another file, two cases that cannot be told apart; `modified` for a PDF with content added after its time stamp; `unsigned` when no time stamp was found.
- In `timestamps`, `time` is the date of the time stamp in UTC, `qualified` says whether it is a qualified time stamp and `test` whether it is a test one, with no value as proof.
- `reason` says why a proof is invalid: `digest_mismatch` for another file or a changed one, `signature_invalid` for a damaged or forged token.
- `checked.sent` says what left the computer. Verifying is free: when the user is unsure which file was time-stamped, try the candidates one by one.

## A whole folder

- Each file gets its own call and its own bundle, written next to it.
- Call `get_quota` first and compare what is left with the number of files. Tell the user how many time stamps the folder will use before starting; when it does not fit, say so before starting, not halfway.
- Run the calls one after the other. The server waits by itself when the API asks to slow down; when a call comes back with a delay, wait that long and go on.

## Refusals

A refusal comes back as a sentence that says what to change. Read it before calling again.

- **A refusal before the call costs nothing**: a missing file, an `output_path` that exists, a file that is not a PDF with `timestamped_pdf`. Fix the argument and call again.
- **A used-up balance.** The message gives the page where the user buys more time stamps. Do not try again.
- **A failure on the side of Obsignus is not counted.** Try once more, then report it.
- **No answer in time.** Call `get_quota` before trying again: the time stamp may have been counted.
- **No API key.** In Claude Code with the Obsignus plugin, the key is the “Obsignus API key” option of the plugin: `/plugin configure obsignus@obsignus`, or `/plugin`, Installed tab, obsignus, Configure options. Elsewhere it is the `OBSIGNUS_API_KEY` variable in the configuration of the MCP server. The user sets it there: never ask for the key in the conversation.
