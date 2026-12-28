// The tools, in process, against a fake Obsignus API.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import { test } from 'node:test';

import { createClient } from '../src/api.js';
import { createTools } from '../src/tools.js';
import { PDF, QUOTA, REPORT, TIME, TOKEN, TSR, fakeApi, makeBundle, makeEnvelope, makeZip, mismatch, stamped, workspace } from './helpers.js';

/** The tools wired to a fake API, with waits that do not wait. */
async function setup({ respond, files = {} } = {}) {
  const api = await fakeApi(respond);
  const space = await workspace(files);
  const waits = [];
  const client = createClient({
    apiKey: 'obs_live_test',
    baseUrl: api.url,
    userAgent: 'obsignus-mcp/test',
    wait: async (ms) => { waits.push(ms); },
  });
  const { tools, callTool } = createTools({ api: client, hasKey: true });
  const schema = (name) => tools.find((tool) => tool.name === name).outputSchema;
  return {
    api,
    space,
    waits,
    tools,
    schema,
    // Every answer of these tests is checked against the schema of its tool, as the official
    // client does with the JSON it receives.
    call: async (name, args, signal = new AbortController().signal) => {
      const result = await callTool(name, args, { signal });
      if (!result.isError) assert.equal(mismatch(schema(name), JSON.parse(JSON.stringify(result.structuredContent))), null, name);
      return result;
    },
    close: async () => { await api.close(); await space.cleanup(); },
  };
}

const text = (result) => result.content[0].text;
const sha = (data) => createHash('sha256').update(data).digest('hex');
const BUNDLE = 'obsignus-ts_0123456789abcdef0123.zip';
const DEVIS = Buffer.from('Quote 2026-117: 1,200 EUR');

test('timestamp_file sends only the hash and the name, and writes the bundle next to the file', async () => {
  const t = await setup({ files: { 'devis.pdf': DEVIS } });
  try {
    const result = await t.call('timestamp_file', { input_path: t.space.file('devis.pdf') });
    assert.equal(result.isError, undefined, text(result));
    assert.deepEqual(result.structuredContent, {
      output_path: t.space.file(BUNDLE),
      timestamp_id: 'ts_0123456789abcdef0123',
      time: TIME,
      level: 'RFC3161',
      format: 'tsr',
      test: false,
      sent: 'hash',
      sha256: sha(DEVIS),
      contents: ['devis.pdf.tsr', 'timestamp.tsr', 'certificates.pem', 'SHA256SUMS', 'attestation.txt', 'journal.json'],
      quota: { mode: 'live', remaining: 41, limit: 41, used: 0, reset: '2027-12-18T10:00:00Z' },
    });
    assert.equal(text(result), JSON.stringify(result.structuredContent));
    const [call] = t.api.calls;
    assert.equal(`${call.method} ${call.path}`, 'POST /v1/timestamp');
    assert.deepEqual(call.fields, { sha256: sha(DEVIS), filename: 'devis.pdf' });
    assert.deepEqual(call.files, []);
    assert.equal(call.headers.authorization, 'Bearer obs_live_test');
    assert.equal(call.headers['user-agent'], 'obsignus-mcp/test');
    // The file is left as it was, and nothing else is written next to it.
    assert.deepEqual(await fs.readFile(t.space.file('devis.pdf')), DEVIS);
    assert.deepEqual((await fs.readdir(t.space.dir)).sort(), ['devis.pdf', BUNDLE]);
  } finally {
    await t.close();
  }
});

test('timestamp_file passes the language of the attestation, and refuses another value', async () => {
  const t = await setup({ files: { 'devis.pdf': DEVIS } });
  try {
    await t.call('timestamp_file', { input_path: t.space.file('devis.pdf'), language: 'fr' });
    assert.equal(t.api.calls[0].fields.lang, 'fr');
    const refused = await t.call('timestamp_file', { input_path: t.space.file('devis.pdf'), language: 'de' });
    assert.equal(refused.isError, true);
    assert.match(text(refused), /"language" must be "en" or "fr"/);
    assert.equal(t.api.calls.length, 1);
  } finally {
    await t.close();
  }
});

test('timestamped_pdf sends the PDF itself and gets it back time-stamped inside', async () => {
  const t = await setup({ files: { 'devis.pdf': PDF } });
  try {
    const result = await t.call('timestamp_file', { input_path: t.space.file('devis.pdf'), timestamped_pdf: true });
    assert.equal(result.isError, undefined, text(result));
    const { structuredContent: out } = result;
    assert.equal(out.sent, 'file');
    assert.equal(out.format, 'pdf');
    assert.equal(out.level, 'PAdES-DTS-LT');
    assert.equal(out.sha256, sha(PDF));
    assert.deepEqual(out.contents.slice(0, 2), ['devis-timestamped.pdf', 'timestamp.tsr']);
    const [call] = t.api.calls;
    assert.deepEqual(call.fields, {});
    assert.deepEqual(call.files.map((file) => [file.field, file.name]), [['file', 'devis.pdf']]);
    assert.deepEqual(call.files[0].content, PDF);
    assert.deepEqual(await fs.readFile(t.space.file('devis.pdf')), PDF);
  } finally {
    await t.close();
  }
});

test('timestamped_pdf is refused before any call for a file that is not a PDF, a protected PDF or one over 25 MB', async () => {
  const encrypted = Buffer.from('%PDF-1.7\n1 0 obj << >> endobj\ntrailer << /Root 1 0 R /Encrypt 5 0 R >>\n%%EOF\n');
  const t = await setup({ files: { 'contrat.docx': 'PK a word document', 'locked.pdf': encrypted, 'big.pdf': Buffer.alloc(25 * 1024 * 1024 + 1, '%PDF-') } });
  try {
    const cases = {
      'contrat.docx': /contrat\.docx is not a PDF: only a PDF comes back with the time stamp inside it\. Time-stamp it by its hash instead/,
      'locked.pdf': /locked\.pdf is protected with a password, so Obsignus cannot put the time stamp inside it/,
      'big.pdf': /big\.pdf weighs 25\.0 MB, more than the 25 MB Obsignus accepts .* a hash has no size limit/,
    };
    for (const [name, message] of Object.entries(cases)) {
      const result = await t.call('timestamp_file', { input_path: t.space.file(name), timestamped_pdf: true });
      assert.equal(result.isError, true, name);
      assert.match(text(result), message);
      assert.match(text(result), /Nothing was sent\.$/);
    }
    assert.equal(t.api.calls.length, 0);
    assert.deepEqual((await fs.readdir(t.space.dir)).sort(), ['big.pdf', 'contrat.docx', 'locked.pdf']);
  } finally {
    await t.close();
  }
});

test('an empty file is not time-stamped', async () => {
  const t = await setup({ files: { 'empty.txt': '' } });
  try {
    const result = await t.call('timestamp_file', { input_path: t.space.file('empty.txt') });
    assert.equal(result.isError, true);
    assert.match(text(result), /empty\.txt is empty: there is nothing to time-stamp/);
    assert.equal(t.api.calls.length, 0);
  } finally {
    await t.close();
  }
});

test('a bundle never overwrites a file: the name moves on, and output_path is refused when taken', async () => {
  const t = await setup({ files: { 'devis.pdf': DEVIS, [BUNDLE]: 'mine', 'taken.zip': 'mine too' } });
  try {
    const moved = await t.call('timestamp_file', { input_path: t.space.file('devis.pdf') });
    assert.equal(moved.structuredContent.output_path, t.space.file('obsignus-ts_0123456789abcdef0123 (2).zip'));
    assert.equal(await fs.readFile(t.space.file(BUNDLE), 'utf8'), 'mine');

    const chosen = await t.call('timestamp_file', { input_path: t.space.file('devis.pdf'), output_path: t.space.file('proof.zip') });
    assert.equal(chosen.structuredContent.output_path, t.space.file('proof.zip'));
    assert.equal((await fs.readFile(t.space.file('proof.zip'))).subarray(0, 2).toString(), 'PK');

    const calls = t.api.calls.length;
    const taken = await t.call('timestamp_file', { input_path: t.space.file('devis.pdf'), output_path: t.space.file('taken.zip') });
    assert.equal(taken.isError, true);
    assert.match(text(taken), /taken\.zip already exists: give another "output_path"\. Nothing was time-stamped\./);
    const nowhere = await t.call('timestamp_file', { input_path: t.space.file('devis.pdf'), output_path: t.space.file('missing/proof.zip') });
    assert.match(text(nowhere), /The folder .*missing does not exist\. Nothing was time-stamped\./);
    assert.equal(t.api.calls.length, calls);
    assert.equal(await fs.readFile(t.space.file('taken.zip'), 'utf8'), 'mine too');
  } finally {
    await t.close();
  }
});

test('a refusal of the API comes back as a sentence, and the reserved output_path is removed', async () => {
  const t = await setup({
    files: { 'devis.pdf': DEVIS },
    respond: () => ({ status: 402, body: { error: 'no_seals_left', message: 'This account has no time stamps left.', pricing_url: 'https://obsignus.com/pricing/' } }),
  });
  try {
    const result = await t.call('timestamp_file', { input_path: t.space.file('devis.pdf'), output_path: t.space.file('proof.zip') });
    assert.equal(result.isError, true);
    assert.equal(text(result), 'The Obsignus account of this API key has no time stamp left. Buy a pack to continue: https://obsignus.com/pricing/');
    assert.deepEqual(await fs.readdir(t.space.dir), ['devis.pdf']);
  } finally {
    await t.close();
  }
});

test('a pricing address that is not one of Obsignus is not repeated to the model', async () => {
  const t = await setup({
    files: { 'devis.pdf': DEVIS },
    respond: () => ({ status: 402, body: { error: 'no_seals_left', pricing_url: 'https://example.com/pay' } }),
  });
  try {
    const result = await t.call('timestamp_file', { input_path: t.space.file('devis.pdf') });
    assert.match(text(result), /Buy a pack to continue: https:\/\/obsignus\.com\/pricing\/$/);
  } finally {
    await t.close();
  }
});

test('a test key says that its time stamp has no value as proof', async () => {
  const t = await setup({
    files: { 'devis.pdf': DEVIS },
    respond: (call) => {
      if (call.path !== '/v1/timestamp') return undefined;
      const response = stamped(call);
      return { ...response, headers: { ...response.headers, 'x-obsignus-mode': 'test' } };
    },
  });
  try {
    const { structuredContent: out } = await t.call('timestamp_file', { input_path: t.space.file('devis.pdf') });
    assert.equal(out.test, true);
    assert.equal(out.quota.mode, 'test');
    assert.equal(out.note, 'This is a test time stamp, made with a test API key: it has no value as proof.');
  } finally {
    await t.close();
  }
});

test('a PDF that Obsignus cannot time-stamp inside comes back in an envelope, and the result says so', async () => {
  const t = await setup({
    files: { 'certified.pdf': PDF },
    respond: (call) => {
      if (call.path !== '/v1/timestamp') return undefined;
      const response = stamped({ ...call, files: [{ ...call.files[0], content: Buffer.from('not read as a PDF') }] });
      return response;
    },
  });
  try {
    const { structuredContent: out } = await t.call('timestamp_file', { input_path: t.space.file('certified.pdf'), timestamped_pdf: true });
    assert.equal(out.format, 'asics');
    assert.match(out.note, /could not put the time stamp inside this PDF .* the bundle holds certified\.pdf\.asics/);
  } finally {
    await t.close();
  }
});

test('rate_limited is waited for and sent again; a time-stamping failure is not', async () => {
  let refusals = 2;
  const t = await setup({
    files: { 'devis.pdf': DEVIS },
    respond: (call) => {
      if (call.path === '/v1/quota') return { status: 503, body: { error: 'timestamp_unavailable' } };
      if (refusals-- > 0) return { status: 429, headers: { 'retry-after': '2' }, body: { error: 'rate_limited' } };
      return undefined;
    },
  });
  try {
    const result = await t.call('timestamp_file', { input_path: t.space.file('devis.pdf') });
    assert.equal(result.isError, undefined, text(result));
    assert.deepEqual(t.waits, [2000, 2000]);
    assert.equal(t.api.calls.length, 3);
    const failed = await t.call('get_quota', {});
    assert.equal(text(failed), 'The time-stamping service is temporarily unavailable, and nothing was counted. Try again in a few minutes.');
    assert.equal(t.api.calls.length, 4);
  } finally {
    await t.close();
  }
});

test('a long rate limit, or one that lasts, goes back to the model with the delay', async () => {
  const t = await setup({
    files: { 'devis.pdf': DEVIS },
    respond: () => ({ status: 429, headers: { 'retry-after': '120' }, body: { error: 'rate_limited' } }),
  });
  try {
    const result = await t.call('timestamp_file', { input_path: t.space.file('devis.pdf') });
    assert.equal(text(result), 'Obsignus asks to slow down. Try again in 120 seconds.');
    assert.deepEqual(t.waits, []);
  } finally {
    await t.close();
  }
});

test('the daily limit of a test key says when it resets', async () => {
  const t = await setup({
    files: { 'devis.pdf': DEVIS },
    respond: () => ({ status: 429, headers: { 'retry-after': '3600' }, body: { error: 'test_daily_limit', limit: 50, reset_at: '2026-12-19T00:00:00Z' } }),
  });
  try {
    const result = await t.call('timestamp_file', { input_path: t.space.file('devis.pdf') });
    assert.equal(text(result), 'This test key has made the 50 test time stamps it may make in a day. It can time-stamp again after midnight UTC (2026-12-19T00:00:00Z).');
    assert.deepEqual(t.waits, []);
  } finally {
    await t.close();
  }
});

test('verify_timestamp: a bundle of a hash is checked with the hash of the file, never the file', async () => {
  const bundle = makeBundle({ object: 'devis.pdf.tsr', content: TSR, document: 'devis.pdf', format: 'tsr' });
  const t = await setup({ files: { [BUNDLE]: bundle, 'elsewhere/devis.pdf': DEVIS } });
  try {
    const result = await t.call('verify_timestamp', { input_path: t.space.file(BUNDLE), document_path: t.space.file('elsewhere/devis.pdf') });
    assert.equal(result.isError, undefined, text(result));
    assert.deepEqual(result.structuredContent, {
      ...REPORT,
      checked: { input: t.space.file(BUNDLE), kind: 'bundle', document: t.space.file('elsewhere/devis.pdf'), sent: 'hash' },
    });
    const [call] = t.api.calls;
    assert.equal(`${call.method} ${call.path}`, 'POST /v1/verify');
    assert.deepEqual(call.fields, { sha256: sha(DEVIS) });
    assert.deepEqual(call.files.map((file) => [file.field, file.name]), [['signature', 'devis.pdf.tsr']]);
    assert.deepEqual(call.files[0].content, TSR);
  } finally {
    await t.close();
  }
});

test('verify_timestamp: a bundle of a hash without its file names the file, and the one next to it', async () => {
  const bundle = makeBundle({ object: 'devis.pdf.tsr', content: TSR, document: 'devis.pdf', format: 'tsr' });
  const t = await setup({ files: { [`alone/${BUNDLE}`]: bundle, [BUNDLE]: bundle, 'devis.pdf': DEVIS } });
  try {
    const alone = await t.call('verify_timestamp', { input_path: t.space.file(`alone/${BUNDLE}`) });
    assert.equal(alone.isError, true);
    assert.equal(text(alone), 'This proof bundle time-stamps devis.pdf by its hash: give document_path, the path of devis.pdf. Only its SHA-256 hash will be sent.');
    const beside = await t.call('verify_timestamp', { input_path: t.space.file(BUNDLE) });
    assert.match(text(beside), new RegExp(`${t.space.file('devis.pdf').replaceAll('\\', '\\\\')} is next to the bundle: pass it if it is that file\\.$`));
    assert.equal(t.api.calls.length, 0);
  } finally {
    await t.close();
  }
});

// The API as it judges a hash: intact for the file time-stamped, not for another one.
const judge = (call) => {
  if (call.path !== '/v1/verify') return undefined;
  const same = call.fields.sha256 === sha(DEVIS);
  return { body: same ? REPORT : { ...REPORT, verdict: 'invalid', reason: 'digest_mismatch' } };
};

test('verify_timestamp: a bundle that also holds its file is checked as it is, with the hash of that file', async () => {
  const bundle = makeBundle({ object: 'devis.pdf.tsr', content: TSR, document: 'devis.pdf', format: 'tsr', kept: { 'devis.pdf': DEVIS } });
  const t = await setup({ files: { [BUNDLE]: bundle }, respond: judge });
  try {
    const result = await t.call('verify_timestamp', { input_path: t.space.file(BUNDLE) });
    assert.equal(result.isError, undefined, text(result));
    assert.deepEqual(result.structuredContent, {
      ...REPORT,
      checked: { input: t.space.file(BUNDLE), kind: 'bundle', document: 'devis.pdf, in the bundle', sent: 'hash' },
    });
    // The file itself is never sent: its hash and the token only.
    const [call] = t.api.calls;
    assert.deepEqual(call.fields, { sha256: sha(DEVIS) });
    assert.deepEqual(call.files.map((file) => [file.field, file.name]), [['signature', 'devis.pdf.tsr']]);
    assert.deepEqual(call.files[0].content, TSR);
  } finally {
    await t.close();
  }
});

test('verify_timestamp: document_path goes before the file in the bundle', async () => {
  const other = Buffer.from('Quote 2026-117: 9,900 EUR');
  const bundle = makeBundle({ object: 'devis.pdf.tsr', content: TSR, document: 'devis.pdf', format: 'tsr', kept: { 'devis.pdf': DEVIS } });
  const t = await setup({ files: { [BUNDLE]: bundle, 'elsewhere/devis.pdf': other }, respond: judge });
  try {
    const result = await t.call('verify_timestamp', { input_path: t.space.file(BUNDLE), document_path: t.space.file('elsewhere/devis.pdf') });
    assert.equal(result.isError, undefined, text(result));
    assert.equal(result.structuredContent.checked.document, t.space.file('elsewhere/devis.pdf'));
    assert.equal(result.structuredContent.verdict, 'invalid');
    assert.deepEqual(t.api.calls.map((call) => call.fields), [{ sha256: sha(other) }]);
  } finally {
    await t.close();
  }
});

test('verify_timestamp: a file changed in the bundle comes out as changed', async () => {
  const changed = Buffer.concat([DEVIS, Buffer.from('.')]);
  const bundle = makeBundle({ object: 'devis.pdf.tsr', content: TSR, document: 'devis.pdf', format: 'tsr', kept: { 'devis.pdf': changed } });
  const t = await setup({ files: { [BUNDLE]: bundle }, respond: judge });
  try {
    const { structuredContent: report } = await t.call('verify_timestamp', { input_path: t.space.file(BUNDLE) });
    assert.deepEqual([report.verdict, report.reason, report.checked.document], ['invalid', 'digest_mismatch', 'devis.pdf, in the bundle']);
    assert.deepEqual(t.api.calls[0].fields, { sha256: sha(changed) });
  } finally {
    await t.close();
  }
});

test('verify_timestamp: a bundle zipped again with its file is recognised, whatever wrote the names', async () => {
  // The proof is named by Obsignus, which composes the accents and closes up the blanks.
  const proof = 'devis \u00e9t\u00e9.pdf.tsr';
  const original = 'devis  e\u0301te\u0301.pdf';
  const make = (more) => makeBundle({ object: proof, content: TSR, document: 'devis \u00e9t\u00e9.pdf', format: 'tsr', kept: { [original]: DEVIS }, folder: 'site/', ...more });
  // A long name is cut to 120 characters, its extension kept.
  const long = `${'a'.repeat(130)}.pdf`;
  const cut = `${'a'.repeat(116)}.pdf.tsr`;
  const files = { 'windows.zip': make(), 'macos.zip': make({ zip: { utf8Flag: false } }), 'long.zip': make({ object: cut, kept: { [long]: DEVIS } }) };
  const t = await setup({ files, respond: judge });
  try {
    for (const [name, document] of [['windows.zip', original], ['macos.zip', original], ['long.zip', long]]) {
      const result = await t.call('verify_timestamp', { input_path: t.space.file(name) });
      assert.equal(result.isError, undefined, `${name}: ${text(result)}`);
      assert.equal(result.structuredContent.checked.document, `${document}, in the bundle`);
      assert.equal(result.structuredContent.verdict, 'intact');
    }
  } finally {
    await t.close();
  }
});

test('verify_timestamp refuses a bundle with two files that are not a file and its proof', async () => {
  const bundle = (kept) => makeBundle({ object: 'devis.pdf.tsr', content: TSR, document: 'devis.pdf', format: 'tsr', kept });
  const t = await setup({ files: { 'other.zip': bundle({ 'facture.pdf': DEVIS }), 'three.zip': bundle({ 'devis.pdf': DEVIS, 'notes.txt': 'x' }) } });
  try {
    for (const name of ['other.zip', 'three.zip']) {
      assert.equal(text(await t.call('verify_timestamp', { input_path: t.space.file(name) })),
        `${name} is a ZIP archive, but not an Obsignus proof bundle or an .asics envelope.`);
    }
    assert.equal(t.api.calls.length, 0);
  } finally {
    await t.close();
  }
});

test('verify_timestamp: a file that cannot be read in the bundle is asked for, and is not needed when it is given', async () => {
  const bundle = makeBundle({ object: 'devis.pdf.tsr', content: TSR, document: 'devis.pdf', format: 'tsr', kept: { 'devis.pdf': DEVIS } });
  // The file is the first entry: its method becomes one that no one reads here (LZMA).
  bundle.writeUInt16LE(14, bundle.indexOf(Buffer.from('504b0102', 'hex')) + 10);
  const t = await setup({ files: { [BUNDLE]: bundle, 'devis.pdf': DEVIS }, respond: judge });
  try {
    const alone = await t.call('verify_timestamp', { input_path: t.space.file(BUNDLE) });
    assert.equal(text(alone), 'The file in this proof bundle cannot be read: devis.pdf uses a compression method this server does not read. ' +
      'Give document_path, the path of devis.pdf. Only its SHA-256 hash will be sent.');
    assert.equal(t.api.calls.length, 0);
    const given = await t.call('verify_timestamp', { input_path: t.space.file(BUNDLE), document_path: t.space.file('devis.pdf') });
    assert.equal(given.structuredContent.verdict, 'intact');
  } finally {
    await t.close();
  }
});

test('verify_timestamp: a file too large for a proof is not read, and the way to check a bundle with a large file is given', async () => {
  const t = await setup({ files: { 'video.zip': '' } });
  try {
    await fs.truncate(t.space.file('video.zip'), 60 * 1024 * 1024);
    assert.equal(text(await t.call('verify_timestamp', { input_path: t.space.file('video.zip') })),
      'video.zip weighs 60.0 MB, more than a proof bundle, a time-stamped PDF, an .asics envelope or a .tsr proof of Obsignus. ' +
      'If it is a proof bundle that also holds a large file, unzip it, then give its .tsr proof as input_path and that file as document_path.');
    assert.equal(t.api.calls.length, 0);
  } finally {
    await t.close();
  }
});

test('verify_timestamp: a bundle of a time-stamped PDF sends that PDF, and leaves document_path aside', async () => {
  const timestamped = Buffer.concat([PDF, Buffer.from('% stamp\n')]);
  const bundle = makeBundle({ object: 'devis-timestamped.pdf', content: timestamped, document: 'devis.pdf', format: 'pdf' });
  const t = await setup({ files: { [BUNDLE]: bundle, 'devis.pdf': PDF } });
  try {
    const alone = await t.call('verify_timestamp', { input_path: t.space.file(BUNDLE) });
    assert.deepEqual(alone.structuredContent.checked, { input: t.space.file(BUNDLE), kind: 'bundle', document: 'devis-timestamped.pdf, in the bundle', sent: 'file' });
    assert.deepEqual(t.api.calls[0].files.map((file) => [file.field, file.name]), [['file', 'devis-timestamped.pdf']]);
    assert.deepEqual(t.api.calls[0].files[0].content, timestamped);
    assert.deepEqual(t.api.calls[0].fields, {});

    const both = await t.call('verify_timestamp', { input_path: t.space.file(BUNDLE), document_path: t.space.file('devis.pdf') });
    assert.equal(both.structuredContent.checked.note, 'devis-timestamped.pdf carries its time stamp inside it and is verified on its own: document_path was not used.');
    assert.deepEqual(t.api.calls[1].files.map((file) => file.name), ['devis-timestamped.pdf']);
  } finally {
    await t.close();
  }
});

test('verify_timestamp: a bundle of an envelope is checked with the hash of the file inside, or of document_path', async () => {
  const contract = Buffer.from('a word document');
  const bundle = makeBundle({ object: 'contrat.docx.asics', content: makeEnvelope('contrat.docx', contract), document: 'contrat.docx', format: 'asics' });
  const t = await setup({ files: { [BUNDLE]: bundle, 'contrat.docx': contract } });
  try {
    const alone = await t.call('verify_timestamp', { input_path: t.space.file(BUNDLE) });
    assert.equal(alone.structuredContent.checked.document, 'contrat.docx, in the envelope contrat.docx.asics');
    assert.equal(alone.structuredContent.checked.sent, 'hash');
    assert.deepEqual(t.api.calls[0].fields, { sha256: sha(contract) });
    assert.deepEqual(t.api.calls[0].files.map((file) => [file.field, file.name]), [['signature', 'contrat.docx.tsr']]);
    assert.deepEqual(t.api.calls[0].files[0].content, TSR);

    await t.call('verify_timestamp', { input_path: t.space.file(BUNDLE), document_path: t.space.file('contrat.docx') });
    assert.deepEqual(t.api.calls[1].fields, { sha256: sha(contract) });
  } finally {
    await t.close();
  }
});

test('verify_timestamp: a time-stamped PDF alone is sent; a .tsr goes with the hash of its file', async () => {
  const t = await setup({ files: { 'devis-timestamped.pdf': PDF, 'devis.pdf.tsr': TSR, 'devis.pdf': DEVIS } });
  try {
    const pdf = await t.call('verify_timestamp', { input_path: t.space.file('devis-timestamped.pdf') });
    assert.deepEqual(pdf.structuredContent.checked, { input: t.space.file('devis-timestamped.pdf'), kind: 'pdf', document: t.space.file('devis-timestamped.pdf'), sent: 'file' });
    assert.deepEqual(t.api.calls[0].files[0].content, PDF);

    const missing = await t.call('verify_timestamp', { input_path: t.space.file('devis.pdf.tsr') });
    assert.equal(text(missing), 'devis.pdf.tsr is a time-stamp proof: give document_path, the path of the file it time-stamps. Only the hash of that file will be sent.');
    const token = await t.call('verify_timestamp', { input_path: t.space.file('devis.pdf.tsr'), document_path: t.space.file('devis.pdf') });
    assert.deepEqual(token.structuredContent.checked, { input: t.space.file('devis.pdf.tsr'), kind: 'token', document: t.space.file('devis.pdf'), sent: 'hash' });
    assert.deepEqual(t.api.calls[1].fields, { sha256: sha(DEVIS) });
    assert.deepEqual(t.api.calls[1].files.map((file) => [file.field, file.name]), [['signature', 'devis.pdf.tsr']]);
    assert.equal(t.api.calls.length, 2);
  } finally {
    await t.close();
  }
});

test('verify_timestamp: an .asics envelope alone is checked by the hash of the file it holds', async () => {
  const contract = Buffer.from('a word document');
  const t = await setup({ files: { 'contrat.docx.asics': makeEnvelope('contrat.docx', contract) } });
  try {
    const result = await t.call('verify_timestamp', { input_path: t.space.file('contrat.docx.asics') });
    assert.deepEqual(result.structuredContent.checked, { input: t.space.file('contrat.docx.asics'), kind: 'envelope', document: 'contrat.docx, in the envelope', sent: 'hash' });
    assert.deepEqual(t.api.calls[0].fields, { sha256: sha(contract) });
    assert.deepEqual(t.api.calls[0].files.map((file) => [file.field, file.name]), [['signature', 'contrat.docx.tst']]);
    assert.deepEqual(t.api.calls[0].files[0].content, TOKEN);
  } finally {
    await t.close();
  }
});

test('verify_timestamp refuses what is no proof, before any call', async () => {
  const t = await setup({
    files: {
      'notes.txt': 'plain text',
      'photos.zip': makeZip({ 'a.jpg': 'x' }),
      'damaged.zip': makeBundle({ object: 'devis.pdf.tsr', content: TSR, document: 'devis.pdf', format: 'tsr' }).subarray(0, 200),
    },
  });
  try {
    assert.match(text(await t.call('verify_timestamp', { input_path: t.space.file('notes.txt') })),
      /^notes\.txt is not a proof bundle, a time-stamped PDF, an \.asics envelope or a \.tsr proof\./);
    assert.equal(text(await t.call('verify_timestamp', { input_path: t.space.file('photos.zip') })),
      'photos.zip is a ZIP archive, but not an Obsignus proof bundle or an .asics envelope.');
    assert.match(text(await t.call('verify_timestamp', { input_path: t.space.file('damaged.zip') })),
      /^damaged\.zip cannot be opened: The archive has no central directory\. Give it as it was received\.$/);
    assert.match(text(await t.call('verify_timestamp', { input_path: t.space.file('nowhere.zip') })), /^File not found: /);
    assert.equal(t.api.calls.length, 0);
  } finally {
    await t.close();
  }
});

test('a bundle stored without compression opens too', async () => {
  const stored = makeZip({
    'devis.pdf.tsr': TSR,
    'timestamp.tsr': TSR,
    'attestation.txt': 'Attestation',
    'journal.json': JSON.stringify({ format: 'tsr', document: { name: 'devis.pdf' }, events: [] }),
  }, { deflate: false });
  const t = await setup({ files: { 'stored.zip': stored, 'devis.pdf': DEVIS } });
  try {
    const result = await t.call('verify_timestamp', { input_path: t.space.file('stored.zip'), document_path: t.space.file('devis.pdf') });
    assert.equal(result.isError, undefined, text(result));
    assert.deepEqual(t.api.calls[0].fields, { sha256: sha(DEVIS) });
  } finally {
    await t.close();
  }
});

test('verify_timestamp words the refusals of the API', async () => {
  const t = await setup({
    files: { 'devis.pdf.tsr': TSR, 'devis.pdf': DEVIS },
    respond: () => ({ status: 422, body: { error: 'signature_unreadable', message: 'The token or signature cannot be read.' } }),
  });
  try {
    const result = await t.call('verify_timestamp', { input_path: t.space.file('devis.pdf.tsr'), document_path: t.space.file('devis.pdf') });
    assert.equal(text(result), 'The time-stamp proof cannot be read: give the .tsr file as it was received.');
  } finally {
    await t.close();
  }
});

test('get_quota returns the balance as the API gives it', async () => {
  const t = await setup();
  try {
    const result = await t.call('get_quota', {});
    assert.deepEqual(result.structuredContent, QUOTA);
    assert.equal(`${t.api.calls[0].method} ${t.api.calls[0].path}`, 'GET /v1/quota');
  } finally {
    await t.close();
  }
});

/** The same schema, closed: it shows a field that is returned and not declared. */
const closed = (schema) => JSON.parse(JSON.stringify(schema), (_, value) => (value?.properties ? { ...value, additionalProperties: false } : value));

// The official client drops an answer that does not match the schema of its tool, once the
// time stamp is spent: what the API returns, today or later, has to go through. `setup`
// checks every answer of this file; the two tests below get the ones the others do not.
test('timestamp_file answers in its output schema, whatever comes with the bundle', async () => {
  const unread = { body: Buffer.from('not a bundle') };
  const answers = [
    // A full answer, with the note of a test key.
    (call) => {
      const response = stamped(call);
      return { ...response, headers: { ...response.headers, 'x-obsignus-mode': 'test' } };
    },
    // A bundle that cannot be read here, without a header: only what this computer knows.
    () => unread,
    // Quota headers that say nothing more than a balance.
    () => ({ ...unread, headers: { 'x-quota-remaining': '40' } }),
    // A level and a format the API does not have yet.
    () => ({ ...unread, headers: { 'x-seal-level': 'A-NEW-LEVEL', 'x-seal-format': 'a_new_format' } }),
  ];
  const t = await setup({ files: { 'devis.pdf': DEVIS }, respond: (call, calls) => answers[calls.length - 1](call) });
  try {
    const results = [];
    for (const _ of answers) results.push((await t.call('timestamp_file', { input_path: t.space.file('devis.pdf') })).structuredContent);
    const [full, bare, balance, later] = results;
    assert.deepEqual(Object.keys(full).sort(), Object.keys(t.schema('timestamp_file').properties).sort());
    assert.equal(mismatch(closed(t.schema('timestamp_file')), full), null);
    assert.deepEqual([bare.timestamp_id, bare.time, bare.level, bare.format, 'contents' in bare, 'quota' in bare], [null, null, null, null, false, false]);
    assert.deepEqual(balance.quota, { mode: null, remaining: 40, limit: null, used: null, reset: null });
    assert.deepEqual([later.level, later.format], ['A-NEW-LEVEL', 'a_new_format']);
  } finally {
    await t.close();
  }
});

test('verify_timestamp and get_quota answer in their output schema, whatever the API returns', async () => {
  const [stamp] = REPORT.timestamps;
  const invalid = { ...stamp, verdict: 'invalid', valid: false };
  const unread = { ...invalid, time: null, authority: null, trusted: false, qualified: false, reason: 'signature_unreadable' };
  const pdf = { ...REPORT, format: 'pdf', file: { name: 'devis.pdf', size: 81, sha256: '0'.repeat(64), signed_sha256: null } };
  const reports = [
    REPORT,
    { ...REPORT, verdict: 'invalid', reason: 'digest_mismatch', timestamps: [{ ...invalid, reason: 'digest_mismatch' }] },
    { ...REPORT, verdict: 'invalid', reason: 'signature_unreadable', timestamps: [unread] },
    { ...pdf, verdict: 'modified', timestamps: [{ ...stamp, field: 'Timestamp1', long_term: true, modified_after: true }] },
    { ...pdf, verdict: 'unsigned', proof: null, timestamps: [] },
    // A PDF that its author also signed, with one signature that cannot be read.
    {
      ...pdf, signed: true, verdict: 'invalid', proof: 'seal', origin: 'unknown', timestamps: [],
      signatures: [
        {
          field: 'Signature1', verdict: 'intact', intact: true, valid: true, covers_whole_file: true, modified_after_signing: false,
          trusted: false, signed_at: null, signer: { name: 'A signer', organization: null, qualified: false, sealed_by_obsignus: false, test: false },
          timestamp: { time: null, valid: false, authority: null }, long_term: false,
        },
        { field: 'Signature2', verdict: 'invalid', intact: false, valid: false },
      ],
    },
    // Values and a field the API does not have yet: this package stays installed while it moves.
    { ...REPORT, verdict: 'a_new_verdict', reason: 'a_new_reason', proof: 'a_new_proof', format: 'new', origin: 'new', a_new_field: { any: 'value' } },
  ];
  const volume = {
    ...QUOTA, plan: 'volume', credits: { remaining: 0, expires_at: null }, trial: null, period: { start: '2026-12-01T00:00:00Z', end: '2027-01-01T00:00:00Z' },
    included: 100, used: 101, remaining: 0, overage: 1, overage_unit_price: { amount_cents: 1, currency: 'eur' }, cap: 200,
  };
  const quotas = [QUOTA, volume, { ...QUOTA, mode: 'test' }, { ...QUOTA, plan: 'a_new_plan', a_new_field: 1 }];
  const answers = { '/v1/verify': [...reports], '/v1/quota': [...quotas] };
  const t = await setup({ files: { 'devis.pdf': PDF }, respond: (call) => ({ body: answers[call.path].shift() }) });
  try {
    const checked = { input: t.space.file('devis.pdf'), kind: 'pdf', document: t.space.file('devis.pdf'), sent: 'file' };
    for (const report of reports) {
      assert.deepEqual((await t.call('verify_timestamp', { input_path: t.space.file('devis.pdf') })).structuredContent, { ...report, checked });
    }
    for (const quota of quotas) assert.deepEqual((await t.call('get_quota', {})).structuredContent, quota);

    // Every field the API returns for a time stamp and for a balance is declared.
    assert.equal(mismatch(closed(t.schema('verify_timestamp')), { ...REPORT, checked: { ...checked, note: '' } }), null);
    for (const quota of [QUOTA, volume]) assert.equal(mismatch(closed(t.schema('get_quota')), quota), null);
    // And these checks do see a difference.
    assert.equal(mismatch(closed(t.schema('get_quota')), quotas[3]), '$.a_new_field is not expected');
    assert.equal(mismatch(t.schema('get_quota'), { ...QUOTA, credits: { ...QUOTA.credits, remaining: '41' } }), '$.credits.remaining is string, not integer');
    assert.equal(mismatch(t.schema('verify_timestamp'), { checked }), '$.verdict is missing');
  } finally {
    await t.close();
  }
});

test('an unknown key and an unknown code are told plainly', async () => {
  const t = await setup({
    respond: (call) => (call.path === '/v1/quota'
      ? { status: 401, body: { error: 'invalid_api_key' } }
      : { status: 400, body: { error: 'something_new', message: 'Something new happened.' } }),
    files: { 'devis.pdf': DEVIS },
  });
  try {
    assert.match(text(await t.call('get_quota', {})), /^Obsignus did not accept the API key: it may have been revoked or mistyped\. Check the “Obsignus API key” option .* or the OBSIGNUS_API_KEY environment variable .*API keys once the account has one\)\.$/);
    assert.equal(text(await t.call('timestamp_file', { input_path: t.space.file('devis.pdf') })), 'Obsignus refused the request (something_new): Something new happened.');
  } finally {
    await t.close();
  }
});

test('the tools say what they send and what a call costs', async () => {
  const t = await setup();
  try {
    const byName = Object.fromEntries(t.tools.map((tool) => [tool.name, tool]));
    assert.deepEqual(Object.keys(byName), ['timestamp_file', 'verify_timestamp', 'get_quota']);
    assert.match(byName.timestamp_file.description, /only the hash and the file name are sent/);
    assert.match(byName.timestamp_file.description, /uses one time stamp from the balance of the API key/);
    assert.match(byName.verify_timestamp.description, /Verifying is free\./);
    assert.match(byName.verify_timestamp.description, /unless the bundle holds that file next to its proof/);
    assert.match(byName.get_quota.description, /Reading it is free\./);
    for (const tool of t.tools) {
      assert.equal(tool.annotations.title, tool.title);
      assert.equal(tool.inputSchema.additionalProperties, false);
      assert.equal(tool.outputSchema.type, 'object');
      // No price, no seal, and the provider is not named.
      assert.doesNotMatch(JSON.stringify(tool), /€|EUR|\$\d|seal|Certigna/i);
    }
  } finally {
    await t.close();
  }
});
