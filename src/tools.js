// The tools of the server: what the model reads, and what a call does.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { ApiError } from './api.js';
import { InputError, checkFolder, discardOutput, inputFile, reserveOutput, resolvePath, sha256Bytes, sha256File, writeNew } from './files.js';
import { NO_KEY, apiErrorText } from './messages.js';
import { ZipError, entries, isEncryptedPdf, isPdf, isTimestampToken, isZip, openBundle, openEnvelope, read } from './zip.js';

export const INSTRUCTIONS =
  'Obsignus gives the files of this computer a qualified electronic time stamp, from a qualified trust service ' +
  'provider under the EU eIDAS regulation: proof that a file existed, exactly as it is, at a given date and time. ' +
  'A time stamp is not a signature: it does not say who wrote or approved the file. timestamp_file computes the ' +
  'SHA-256 hash of the file on this computer and sends only that hash and the file name, so the document does not ' +
  'have to leave this computer; the file itself is sent only when the user asks for a time-stamped PDF. The proof ' +
  'bundle, a .zip file, is written next to the file, or at output_path, and the file is left unchanged. Each time ' +
  'stamp uses one from the balance of the API key; a refused call and a failure on the side of Obsignus are not ' +
  'counted. verify_timestamp checks a proof bundle as it is, a time-stamped PDF, an .asics envelope or a .tsr proof ' +
  'with its file: only the time-stamp token and the hash of the document are sent, except for a time-stamped PDF, ' +
  'which is sent itself. Verifying is free, and so is get_quota, which tells what is left.';

// The largest file the API accepts, to time-stamp or to verify.
export const MAX_FILE_BYTES = 25 * 1024 * 1024;

const megabytes = (bytes) => `${(bytes / (1024 * 1024)).toFixed(1)} MB`;

const INPUT_PATH = {
  type: 'string',
  description: 'Path of the file on this computer: absolute, or relative to the working directory of the server.',
};

// What each tool answers, for a client that writes code or checks what it receives. Loose on
// purpose: the official client drops an answer that does not match, once the time stamp is
// spent, and this package stays as it is on the user's computer while the API moves. So a
// value that comes from the API has no closed list, an extra field is accepted, and only what
// is always there is required.
const TIMESTAMP_SCHEMA = {
  type: 'object',
  properties: {
    output_path: { type: 'string', description: 'Path of the proof bundle, a .zip file.' },
    timestamp_id: { type: ['string', 'null'], description: 'Identifier of the time stamp, such as ts_0123456789abcdef0123.' },
    time: { type: ['string', 'null'], description: 'Date and time of the time stamp, in UTC, such as 2026-12-18T10:00:00Z.' },
    level: {
      type: ['string', 'null'],
      description: 'RFC3161 for a hash, PAdES-DTS-LT for a PDF (PAdES-DTS with a test key), ASiC-S-TST for an envelope.',
    },
    format: {
      type: ['string', 'null'],
      description:
        'What came back: tsr, the time-stamp token of the hash; pdf, the time-stamped PDF; asics, an envelope that holds the ' +
        'file and its token.',
    },
    test: { type: 'boolean', description: 'A test time stamp, which has no value as proof.' },
    sent: { type: 'string', enum: ['hash', 'file'], description: 'What was sent to Obsignus.' },
    sha256: { type: 'string', description: 'SHA-256 hash of the file, in hexadecimal.' },
    contents: { type: 'array', items: { type: 'string' }, description: 'Names of the files in the bundle.' },
    quota: {
      type: 'object',
      description: 'What the API key has left after this time stamp.',
      properties: {
        mode: { type: ['string', 'null'], description: 'live or test.' },
        remaining: { type: ['integer', 'null'], description: 'Time stamps left; today, for a test key.' },
        limit: { type: ['integer', 'null'], description: 'Time stamps available: the balance, or the daily limit of a test key.' },
        used: { type: ['integer', 'null'], description: 'Time stamps used out of that limit.' },
        reset: { type: ['string', 'null'], description: 'Expiry of the balance, or the next midnight for a test key, in UTC.' },
      },
    },
    note: { type: 'string', description: 'What to tell the user about this time stamp, when there is something to tell.' },
  },
  required: ['output_path', 'timestamp_id', 'time', 'level', 'format', 'test', 'sent', 'sha256'],
};

const REPORT_SCHEMA = {
  type: 'object',
  properties: {
    verdict: {
      type: 'string',
      description:
        'intact: the file is unchanged since its time stamp; modified: content was added to the PDF afterwards; invalid: the file ' +
        'or the proof does not match, see reason; unsigned: neither a time stamp nor a signature was found.',
    },
    reason: {
      type: ['string', 'null'],
      description:
        'Why the verdict is invalid: digest_mismatch, the file changed or is not the one time-stamped; signature_invalid, the ' +
        'proof is altered; signature_unreadable, the proof cannot be read. null otherwise, and always for a PDF.',
    },
    timestamps: {
      type: 'array',
      description: 'The time stamps found, most often one.',
      items: {
        type: 'object',
        properties: {
          verdict: { type: 'string', description: 'intact or invalid.' },
          time: { type: ['string', 'null'], description: 'Date and time it gives, in UTC.' },
          qualified: { type: 'boolean', description: 'A qualified time stamp, from a recognised authority.' },
          test: { type: 'boolean', description: 'A test time stamp, which has no value as proof.' },
          valid: { type: 'boolean', description: 'Intact, and from a recognised authority.' },
          trusted: { type: 'boolean', description: 'From a recognised authority.' },
          authority: { type: ['string', 'null'], description: 'Name of the time-stamping authority.' },
          modified_after: { type: 'boolean', description: 'For a PDF: content was added after it.' },
          long_term: { type: 'boolean', description: 'Comes with the data that validates it later on.' },
          reason: { type: ['string', 'null'], description: 'Why it is invalid, as in the reason of the report.' },
          field: { type: ['string', 'null'], description: 'For a PDF: name of the field that holds it.' },
        },
        required: ['verdict', 'time', 'qualified', 'test'],
      },
    },
    proof: {
      type: ['string', 'null'],
      description: 'What proves the file: timestamp for a time stamp alone, another value when the file is also signed, null for neither.',
    },
    format: {
      type: 'string',
      description: 'What Obsignus checked: pdf, a PDF; tsr, a time-stamp token, including the one of an envelope.',
    },
    file: {
      type: 'object',
      description: 'The file the proof was checked against.',
      properties: {
        name: { type: ['string', 'null'], description: 'null when only its hash was sent.' },
        size: { type: ['integer', 'null'], description: 'In bytes; null when only its hash was sent.' },
        sha256: { type: 'string', description: 'Its SHA-256 hash.' },
        signed_sha256: { type: ['string', 'null'], description: 'The SHA-256 hash the proof covers; null for a PDF.' },
      },
    },
    signed: { type: 'boolean', description: 'The file also carries an electronic signature. A time stamp alone is not one.' },
    signatures: {
      type: 'array',
      description: 'Its electronic signatures, if any.',
      items: {
        type: 'object',
        properties: {
          verdict: { type: 'string', description: 'intact, modified or invalid.' },
          signed_at: { type: ['string', 'null'], description: 'Date and time of the signature, in UTC, when a time stamp establishes it.' },
          trusted: { type: 'boolean', description: 'From a recognised signer.' },
          signer: {
            type: 'object',
            properties: { name: { type: ['string', 'null'] }, organization: { type: ['string', 'null'] } },
          },
        },
      },
    },
    origin: { type: ['string', 'null'], description: 'Who signed: obsignus, recognised, test or unknown; null without a signature.' },
    checked: {
      type: 'object',
      description: 'What this server read on this computer, and what it sent.',
      properties: {
        input: { type: 'string', description: 'Path of the proof, from input_path.' },
        kind: { type: 'string', enum: ['bundle', 'pdf', 'envelope', 'token'], description: 'What input_path is.' },
        document: { type: 'string', description: 'The file checked: its path, or its name in the bundle or in the envelope.' },
        sent: { type: 'string', enum: ['hash', 'file'], description: 'What was sent to Obsignus: the hash of that file with its token, or the PDF.' },
        note: { type: 'string', description: 'Says that document_path was not used, when it was given for nothing.' },
      },
      required: ['input', 'kind', 'document', 'sent'],
    },
  },
  required: ['verdict', 'reason', 'timestamps', 'checked'],
};

const QUOTA_SCHEMA = {
  type: 'object',
  properties: {
    mode: { type: 'string', description: 'live or test: the kind of API key.' },
    credits: {
      type: 'object',
      description: 'The time stamps bought, for a live key.',
      properties: {
        remaining: { type: 'integer', description: 'Time stamps left.' },
        expires_at: { type: ['string', 'null'], description: 'Until when they are valid, in UTC; null when none is left.' },
      },
      required: ['remaining', 'expires_at'],
    },
    test: {
      type: 'object',
      description: 'The test time stamps, for a test key.',
      properties: {
        daily_limit: { type: 'integer', description: 'How many a day.' },
        used_today: { type: 'integer', description: 'Made today.' },
        remaining_today: { type: 'integer', description: 'Left today.' },
        resets_at: { type: 'string', description: 'When the next day starts, in UTC.' },
      },
      required: ['daily_limit', 'used_today'],
    },
    trial: {
      type: ['object', 'null'],
      description: 'The free time stamps of the account, if it has any; null with the tailored offer.',
      properties: {
        credits: { type: 'integer', description: 'Given with the account.' },
        used: { type: 'integer' },
        remaining: { type: 'integer' },
        expires_at: { type: 'string', description: 'Until when they are valid, in UTC.' },
        expired: { type: 'boolean' },
      },
    },
    plan: { type: 'string', description: 'volume for the tailored offer; trial for any other account, even one that bought packs.' },
    period: {
      type: ['object', 'null'],
      description: 'Tailored offer only: its current month, in UTC; null otherwise.',
      properties: { start: { type: 'string' }, end: { type: 'string' } },
    },
    included: { type: 'integer', description: 'Tailored offer only; 0 otherwise.' },
    used: { type: 'integer', description: 'Tailored offer only; 0 otherwise.' },
    remaining: { type: 'integer', description: 'Tailored offer only; 0 otherwise: the time stamps bought are in credits.remaining.' },
    overage: { type: 'integer', description: 'Tailored offer only; 0 otherwise.' },
    overage_unit_price: {
      type: ['object', 'null'],
      description: 'Tailored offer only; null otherwise.',
      properties: { amount_cents: { type: 'integer' }, currency: { type: 'string' } },
    },
    cap: { type: 'integer', description: 'Tailored offer only; 0 otherwise.' },
  },
  required: ['mode', 'credits', 'test'],
};

export const TOOLS = [
  {
    name: 'timestamp_file',
    title: 'Time-Stamp File',
    description:
      'Gives a file a qualified electronic time stamp: proof that it existed, exactly as it is, at the date and time of the ' +
      'call. By default the SHA-256 hash of the file is computed on this computer, and only the hash and the file name are ' +
      'sent: the document does not have to leave this computer, whatever its type and size. The proof bundle, ' +
      'obsignus-ts_….zip, is written next to the file, or at output_path. It holds the time-stamp token of the hash ' +
      '(<file name>.tsr), the certificates, an attestation and a journal: keep it with the file, which is left unchanged. ' +
      'With timestamped_pdf, a PDF of up to 25 MB is sent instead, and the bundle holds <name>-timestamped.pdf, the PDF ' +
      'with the time stamp inside it. Each call that returns a bundle uses one time stamp from the balance of the API ' +
      'key. A test key makes test time stamps, which have no value as proof.',
    inputSchema: {
      type: 'object',
      properties: {
        input_path: INPUT_PATH,
        timestamped_pdf: {
          type: 'boolean',
          description:
            'Send the PDF itself, so that it comes back with the time stamp inside it. Only for a PDF of up to 25 MB, and ' +
            'only when the user asks for a time-stamped PDF. Default: false, only the hash is sent.',
        },
        language: {
          type: 'string',
          enum: ['en', 'fr'],
          description: 'Language of the attestation in the proof bundle. Default: the language of the Obsignus account.',
        },
        output_path: {
          type: 'string',
          description:
            'Where to write the proof bundle, a .zip file. Optional: by default next to the file, under the name Obsignus ' +
            'gives it. An existing file is never overwritten.',
        },
      },
      required: ['input_path'],
      additionalProperties: false,
    },
    outputSchema: TIMESTAMP_SCHEMA,
    // Each call writes a new file and never replaces one; a time stamp is spent.
    annotations: { title: 'Time-Stamp File', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  },
  {
    name: 'verify_timestamp',
    title: 'Verify Time Stamp',
    description:
      'Checks a time stamp: whether the file is unchanged since it was time-stamped, at which date and time, and whether ' +
      'the time stamp is qualified. input_path is an Obsignus proof bundle (.zip), as it is, without unzipping it; a ' +
      'time-stamped PDF; an .asics envelope; or a .tsr proof. A proof bundle of a hash and a .tsr proof also need ' +
      'document_path, the file they time-stamp, unless the bundle holds that file next to its proof. The hash of the ' +
      'document is computed on this computer, and only the time-stamp token and that hash are sent. A time-stamped PDF is ' +
      'sent itself, since its time stamp is inside it; Obsignus does not keep it. Verifying is free.',
    inputSchema: {
      type: 'object',
      properties: {
        input_path: {
          type: 'string',
          description:
            'Path of what to verify: an Obsignus proof bundle (.zip), a time-stamped PDF, an .asics envelope or a .tsr proof.',
        },
        document_path: {
          type: 'string',
          description:
            'Path of the file the proof time-stamps, for a proof bundle of a hash or a .tsr proof. Only its SHA-256 hash is ' +
            'sent. When the bundle holds that file too, leave it out, or give it to check your own copy instead.',
        },
      },
      required: ['input_path'],
      additionalProperties: false,
    },
    outputSchema: REPORT_SCHEMA,
    annotations: { title: 'Verify Time Stamp', readOnlyHint: true, openWorldHint: true },
  },
  {
    name: 'get_quota',
    title: 'Get Quota',
    description:
      'Returns the balance of the Obsignus API key: the time stamps it may still make and until when, or, for a test key, ' +
      'the test time stamps made today and the daily limit. Reading it is free.',
    inputSchema: { type: 'object', additionalProperties: false },
    outputSchema: QUOTA_SCHEMA,
    annotations: { title: 'Get Quota', readOnlyHint: true, openWorldHint: false },
  },
];

const toolResult = (data) => ({ content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data });
// A tool error is a result, not a protocol error: it is the form the model reads, so the
// only one it can act on.
const toolError = (text) => ({ content: [{ type: 'text', text }], isError: true });

// The name the API gives the bundle in Content-Disposition, reduced to a plain file name.
function bundleName(headers, id) {
  const given = /filename="([^"/\\]+)"/.exec(headers.get('content-disposition') ?? '')?.[1];
  if (given && /^[\w.-]+\.zip$/.test(given)) return given;
  return /^[\w-]+$/.test(id ?? '') ? `obsignus-${id}.zip` : 'obsignus-timestamp.zip';
}

// The X-Quota headers: what the key may still time-stamp, and when that changes.
function quotaOf(headers) {
  const count = (name) => {
    const value = Number(headers.get(name));
    return headers.get(name) !== null && Number.isFinite(value) ? value : null;
  };
  if (headers.get('x-quota-remaining') === null) return undefined;
  return {
    mode: headers.get('x-obsignus-mode'),
    remaining: count('x-quota-remaining'),
    limit: count('x-quota-limit'),
    used: count('x-quota-used'),
    reset: headers.get('x-quota-reset') || null,
  };
}

// Writes the bundle where it was asked for. A time stamp is spent by now: when that place
// fails, the bundle goes to the temporary folder rather than nowhere, and the model is told.
async function saveBundle(bundle, { output, dir, name }) {
  const rescue = async (wanted, error) => {
    const file = await writeNew(os.tmpdir(), name, bundle);
    return { file, warning: `Could not write ${wanted} (${error.message}): the proof bundle was saved at ${file} instead. Move it next to the file it proves.` };
  };
  if (output) {
    try {
      await output.handle.writeFile(bundle);
      await output.handle.close();
      return { file: output.file };
    } catch (error) {
      await discardOutput(output);
      return rescue(output.file, error);
    }
  }
  try {
    return { file: await writeNew(dir, name, bundle) };
  } catch (error) {
    return rescue(path.join(dir, name), error);
  }
}

async function timestampFile(args, api, signal) {
  const input = await inputFile(args.input_path, 'input_path');
  if (args.timestamped_pdf !== undefined && typeof args.timestamped_pdf !== 'boolean') {
    throw new InputError('"timestamped_pdf" must be true or false.');
  }
  if (args.language !== undefined && args.language !== 'en' && args.language !== 'fr') {
    throw new InputError('"language" must be "en" or "fr".');
  }
  if (input.size === 0) throw new InputError(`${input.path} is empty: there is nothing to time-stamp. Nothing was sent.`);
  const sendPdf = args.timestamped_pdf === true;
  let pdf;
  if (sendPdf) {
    if (input.size > MAX_FILE_BYTES) {
      throw new InputError(
        `${input.name} weighs ${megabytes(input.size)}, more than the 25 MB Obsignus accepts for a PDF to time-stamp inside. ` +
        'Time-stamp it by its hash instead, without timestamped_pdf: a hash has no size limit. Nothing was sent.',
      );
    }
    pdf = await fs.readFile(input.path);
    if (!isPdf(pdf)) {
      throw new InputError(
        `${input.name} is not a PDF: only a PDF comes back with the time stamp inside it. Time-stamp it by its hash ` +
        'instead, without timestamped_pdf. Nothing was sent.',
      );
    }
    if (isEncryptedPdf(pdf)) {
      throw new InputError(
        `${input.name} is protected with a password, so Obsignus cannot put the time stamp inside it. Time-stamp it by ` +
        'its hash instead, without timestamped_pdf. Nothing was sent.',
      );
    }
  }

  // Where the bundle goes is settled before a time stamp is spent.
  const output = args.output_path !== undefined ? await reserveOutput(args.output_path) : undefined;
  let response;
  let sha256;
  try {
    if (!output) await checkFolder(path.dirname(input.path));
    sha256 = sendPdf ? sha256Bytes(pdf) : await sha256File(input.path, signal);
    const request = sendPdf ? { file: { bytes: pdf, name: input.name } } : { sha256, filename: input.name };
    response = await api.timestamp({ ...request, lang: args.language }, { signal });
  } catch (error) {
    if (output) await discardOutput(output);
    throw error;
  }

  const { bundle, headers } = response;
  const id = headers.get('x-seal-id') ?? undefined;
  const saved = await saveBundle(bundle, { output, dir: path.dirname(input.path), name: bundleName(headers, id) });
  // What the bundle says of itself. A bundle this server cannot read is still the proof:
  // it is written as it came, and the headers tell the rest.
  let journal = {};
  let contents;
  try {
    contents = entries(bundle).map((entry) => entry.name);
    journal = openBundle(bundle)?.journal ?? {};
  } catch {
    // Nothing to add.
  }
  const stamped = Array.isArray(journal.events) ? journal.events.find((event) => event?.event === 'timestamped') : undefined;
  const format = headers.get('x-seal-format') ?? journal.format ?? null;
  const test = (headers.get('x-obsignus-mode') ?? journal.mode) === 'test';
  const notes = [];
  if (sendPdf && format === 'asics') {
    notes.push(
      `Obsignus could not put the time stamp inside this PDF (a PDF certified against any change, or one it cannot read): ` +
      `the bundle holds ${input.name}.asics, an envelope that keeps the PDF unchanged with its time-stamp token.`,
    );
  }
  if (test) notes.push('This is a test time stamp, made with a test API key: it has no value as proof.');
  if (saved.warning) notes.push(saved.warning);
  return {
    output_path: saved.file,
    timestamp_id: id ?? journal.seal_id ?? null,
    time: stamped?.at ?? null,
    level: headers.get('x-seal-level') ?? journal.level ?? null,
    format,
    test,
    sent: sendPdf ? 'file' : 'hash',
    sha256,
    ...(contents ? { contents } : {}),
    ...(quotaOf(headers) ? { quota: quotaOf(headers) } : {}),
    ...(notes.length ? { note: notes.join(' ') } : {}),
  };
}

// What verify_timestamp found in input_path, and what it sends for it.
const kindOf = (bytes) => {
  if (isZip(bytes)) return 'zip';
  if (isPdf(bytes)) return 'pdf';
  if (isTimestampToken(bytes)) return 'token';
  return 'other';
};

async function documentHash(args, signal) {
  const document = await inputFile(args.document_path, 'document_path');
  return { document: document.path, sha256: await sha256File(document.path, signal) };
}

async function verifyTimestamp(args, api, signal) {
  const input = await inputFile(args.input_path, 'input_path');
  if (args.document_path !== undefined) resolvePath(args.document_path, 'document_path');
  // A proof bundle weighs what its time-stamped PDF weighs, 25 MB at most, with its proof.
  // Beyond that, a file is no proof of Obsignus, or it is a bundle kept with a large file:
  // it is not read into memory.
  if (input.size > 2 * MAX_FILE_BYTES + 1024 * 1024) {
    throw new InputError(
      `${input.name} weighs ${megabytes(input.size)}, more than a proof bundle, a time-stamped PDF, an .asics envelope or a .tsr ` +
      'proof of Obsignus. If it is a proof bundle that also holds a large file, unzip it, then give its .tsr proof as input_path ' +
      'and that file as document_path.',
    );
  }
  const bytes = await fs.readFile(input.path);
  const unused = (name) => (args.document_path !== undefined
    ? { note: `${name} carries its time stamp inside it and is verified on its own: document_path was not used.` }
    : {});

  // A time-stamped PDF, sent itself.
  const sendPdf = async (pdf, name, checked) => {
    if (pdf.length > MAX_FILE_BYTES) {
      throw new InputError(`${name} weighs ${megabytes(pdf.length)}, more than the 25 MB Obsignus verifies.`);
    }
    const report = await api.verify({ file: { bytes: pdf, name } }, { signal });
    return { ...report, checked: { ...checked, document: checked.document ?? name, sent: 'file', ...unused(name) } };
  };
  // A token, with the hash of the file it covers: the file itself stays here.
  const sendHash = async (token, tokenName, sha256, checked) => {
    const report = await api.verify({ signature: { bytes: token, name: tokenName }, sha256 }, { signal });
    return { ...report, checked: { ...checked, sent: 'hash' } };
  };

  const kind = kindOf(bytes);
  if (kind === 'pdf') return sendPdf(bytes, input.name, { input: input.path, kind: 'pdf', document: input.path });
  if (kind === 'token') {
    if (args.document_path === undefined) {
      throw new InputError(`${input.name} is a time-stamp proof: give document_path, the path of the file it time-stamps. Only the hash of that file will be sent.`);
    }
    const { document, sha256 } = await documentHash(args, signal);
    return sendHash(bytes, input.name, sha256, { input: input.path, kind: 'token', document });
  }
  if (kind !== 'zip') {
    throw new InputError(
      `${input.name} is not a proof bundle, a time-stamped PDF, an .asics envelope or a .tsr proof. To check a file, give ` +
      'its proof as input_path and the file as document_path.',
    );
  }

  let bundle;
  let envelope;
  try {
    bundle = openBundle(bytes);
    if (!bundle) envelope = openEnvelope(bytes);
  } catch (error) {
    if (!(error instanceof ZipError)) throw error;
    throw new InputError(`${input.name} cannot be opened: ${error.message} Give it as it was received.`);
  }

  if (envelope) {
    const checked = { input: input.path, kind: 'envelope' };
    if (args.document_path !== undefined) {
      const { document, sha256 } = await documentHash(args, signal);
      return sendHash(envelope.token, `${envelope.file.name}.tst`, sha256, { ...checked, document });
    }
    return sendHash(envelope.token, `${envelope.file.name}.tst`, sha256Bytes(envelope.file.bytes), {
      ...checked, document: `${envelope.file.name}, in the envelope`,
    });
  }
  if (!bundle) {
    throw new InputError(`${input.name} is a ZIP archive, but not an Obsignus proof bundle or an .asics envelope.`);
  }

  // A proof bundle: what it holds decides what is checked.
  const checked = { input: input.path, kind: 'bundle' };
  const { object, token, journal } = bundle;
  const original = typeof journal.document?.name === 'string' && journal.document.name ? path.basename(journal.document.name) : undefined;
  const objectKind = kindOf(object.bytes);
  if (objectKind === 'pdf') return sendPdf(object.bytes, object.name, { ...checked, document: `${object.name}, in the bundle` });
  if (objectKind === 'zip') {
    let inner;
    try {
      inner = openEnvelope(object.bytes);
    } catch (error) {
      if (!(error instanceof ZipError)) throw error;
    }
    if (!inner) throw new InputError(`The envelope ${object.name} in ${input.name} cannot be read, or holds no time-stamp token.`);
    if (args.document_path !== undefined) {
      const { document, sha256 } = await documentHash(args, signal);
      return sendHash(token, `${inner.file.name}.tsr`, sha256, { ...checked, document });
    }
    return sendHash(token, `${inner.file.name}.tsr`, sha256Bytes(inner.file.bytes), {
      ...checked, document: `${inner.file.name}, in the envelope ${object.name}`,
    });
  }
  if (objectKind === 'token') {
    // The file kept with its proof: its hash is computed here, as for any other file.
    if (args.document_path === undefined && bundle.file) {
      let kept;
      try {
        kept = read(bytes, bundle.file.entry);
      } catch (error) {
        if (!(error instanceof ZipError)) throw error;
        throw new InputError(
          `The file in this proof bundle cannot be read: ${error.message} Give document_path, the path of ` +
          `${bundle.file.name}. Only its SHA-256 hash will be sent.`,
        );
      }
      return sendHash(object.bytes, object.name, sha256Bytes(kept), { ...checked, document: `${bundle.file.name}, in the bundle` });
    }
    if (args.document_path === undefined) {
      const name = original ?? object.name.replace(/\.tsr$/i, '');
      let hint = '';
      const beside = path.join(path.dirname(input.path), name);
      if (await fs.stat(beside).then((stats) => stats.isFile(), () => false)) {
        hint = ` ${beside} is next to the bundle: pass it if it is that file.`;
      }
      throw new InputError(
        `This proof bundle time-stamps ${name} by its hash: give document_path, the path of ${name}. Only its SHA-256 ` +
        `hash will be sent.${hint}`,
      );
    }
    const { document, sha256 } = await documentHash(args, signal);
    return sendHash(object.bytes, object.name, sha256, { ...checked, document });
  }
  throw new InputError(`${input.name} holds ${object.name}, which is not a time-stamp proof this server can check.`);
}

/**
 *   api: the Obsignus client (api.js)
 *   hasKey: whether an API key is configured
 * Returns the tool definitions and the function that runs a call.
 */
export function createTools({ api, hasKey }) {
  async function callTool(name, args, { signal }) {
    if (!hasKey) return toolError(NO_KEY);
    try {
      if (name === 'timestamp_file') return toolResult(await timestampFile(args, api, signal));
      if (name === 'verify_timestamp') return toolResult(await verifyTimestamp(args, api, signal));
      return toolResult(await api.quota({ signal }));
    } catch (error) {
      if (error instanceof InputError) return toolError(error.message);
      if (error instanceof ApiError) {
        return toolError(apiErrorText(error, name === 'timestamp_file' ? TIMESTAMP_MESSAGES : {}));
      }
      if (error.name === 'TimeoutError') {
        return toolError(name === 'timestamp_file'
          ? 'Obsignus did not answer in time. Call get_quota to see whether the time stamp was counted before trying again.'
          : 'Obsignus did not answer in time. Try again in a moment.');
      }
      if (error instanceof TypeError && error.message === 'fetch failed') {
        return toolError('Could not reach Obsignus. Check the network connection and try again. Nothing was counted.');
      }
      if (typeof error.code === 'string' && error.syscall) return toolError(`Could not read or write a file: ${error.message}`);
      // A call cancelled by the client ends here too: the protocol layer sends nothing back.
      throw error;
    }
  }

  return { tools: TOOLS, callTool };
}

// The codes timestamp_file words itself.
const TIMESTAMP_MESSAGES = {
  file_too_large: 'The PDF is larger than the 25 MB Obsignus accepts. Time-stamp it by its hash instead, without timestamped_pdf: a hash has no size limit.',
};
