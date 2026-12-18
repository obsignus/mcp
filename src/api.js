// The Obsignus API, as the tools need it: time-stamp a hash or a PDF, verify a time stamp,
// read the quota.
import { openAsBlob } from 'node:fs';

export const DEFAULT_BASE_URL = 'https://api.obsignus.com/v1';

// A backstop: the MCP client has its own timeout and cancels the request first. A time
// stamp takes seconds; the rest is the transfer of a PDF of up to 25 MB, both ways.
const REQUEST_TIMEOUT_MS = 5 * 60_000;

// The API answers 429 `rate_limited` with a Retry-After header, before it does anything:
// such a call is safe to send again. Nothing else is retried, a 503 least of all: on a
// time stamp, it may come after the time-stamping authority was called, and the user
// decides whether to try again. A tool call must not hang for minutes either: beyond
// these bounds the error goes back to the model, with the delay.
const MAX_RETRIES = 2;
const MAX_WAIT_SECONDS = 30;
const DEFAULT_RETRY_AFTER_SECONDS = 30;

/** A response of the API that is not a success: HTTP status, JSON body, seconds to wait. */
export class ApiError extends Error {
  constructor(status, body, retryAfter) {
    super(`Obsignus answered HTTP ${status}`);
    this.status = status;
    this.body = body;
    this.code = typeof body.error === 'string' ? body.error : undefined;
    this.retryAfter = retryAfter;
  }
}

const sleep = (ms, signal) => new Promise((resolve, reject) => {
  const timer = setTimeout(resolve, ms);
  signal?.addEventListener('abort', () => { clearTimeout(timer); reject(signal.reason); }, { once: true });
});

async function jsonOf(response) {
  try {
    const body = await response.json();
    return body !== null && typeof body === 'object' && !Array.isArray(body) ? body : {};
  } catch {
    // Not JSON: an HTML error page from a proxy, for example.
    return {};
  }
}

function retryAfterSeconds(response, body) {
  const seconds = Number(response.headers.get('retry-after') ?? body.retry_after);
  return Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds) : DEFAULT_RETRY_AFTER_SECONDS;
}

/** A part of a form: a file on disk, read as it is sent, or bytes already in memory. */
async function blobOf(part) {
  return part.path ? openAsBlob(part.path) : new Blob([part.bytes]);
}

/**
 *   apiKey: the Obsignus API key
 *   baseUrl: the API root, changed only by the tests
 *   userAgent: `obsignus-mcp/<version>`
 */
export function createClient({ apiKey, baseUrl = DEFAULT_BASE_URL, userAgent, wait = sleep }) {
  // `makeBody` builds the body again for each attempt: a sent body cannot be sent twice.
  async function request(method, pathname, { makeBody, signal } = {}) {
    for (let attempt = 0; ; attempt++) {
      const response = await fetch(`${baseUrl}${pathname}`, {
        method,
        headers: { Authorization: `Bearer ${apiKey}`, 'User-Agent': userAgent },
        body: makeBody ? await makeBody() : undefined,
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]) : AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (response.ok) return response;
      const body = await jsonOf(response);
      const retryAfter = retryAfterSeconds(response, body);
      const retryable = response.status === 429 && body.error === 'rate_limited';
      if (!retryable || attempt >= MAX_RETRIES || retryAfter > MAX_WAIT_SECONDS) {
        throw new ApiError(response.status, body, response.status === 429 ? retryAfter : undefined);
      }
      await wait(retryAfter * 1000, signal);
    }
  }

  return {
    /**
     * POST /timestamp, with the hash of a file (`sha256`, `filename`) or the file itself
     * (`file`: { path, name }). Resolves to the proof bundle and the response headers.
     */
    async timestamp({ sha256, filename, file, lang }, { signal } = {}) {
      const makeBody = async () => {
        const form = new FormData();
        if (file) {
          form.append('file', await blobOf(file), file.name);
        } else {
          form.append('sha256', sha256);
          form.append('filename', filename);
        }
        if (lang) form.append('lang', lang);
        return form;
      };
      const response = await request('POST', '/timestamp', { makeBody, signal });
      return { bundle: Buffer.from(await response.arrayBuffer()), headers: response.headers };
    },

    /**
     * POST /verify, with a time-stamped file (`file`: { path } or { bytes }, and `name`),
     * or a time-stamp token (`signature`: { bytes, name }) and the hash of the file it
     * covers (`sha256`). Resolves to the report of the API.
     */
    async verify({ file, signature, sha256 }, { signal } = {}) {
      const makeBody = async () => {
        const form = new FormData();
        if (file) form.append('file', await blobOf(file), file.name);
        if (signature) form.append('signature', await blobOf(signature), signature.name);
        if (sha256) form.append('sha256', sha256);
        return form;
      };
      return jsonOf(await request('POST', '/verify', { makeBody, signal }));
    },

    async quota({ signal } = {}) {
      return jsonOf(await request('GET', '/quota', { signal }));
    },
  };
}
