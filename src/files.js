// The paths the model gives: where a file is read, and where a proof bundle is written.
import { createHash, randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

/** A problem with a path or an argument: its message becomes the tool error. */
export class InputError extends Error {}

/** An absolute path for what the model wrote: `~` is the home folder, the rest is relative to the working directory. */
export function resolvePath(given, argument) {
  if (typeof given !== 'string' || given.trim() === '') {
    throw new InputError(`"${argument}" must be the path of a file.`);
  }
  const inHome = given === '~' || given.startsWith('~/') || given.startsWith('~\\');
  return path.resolve(inHome ? path.join(os.homedir(), given.slice(1)) : given);
}

/** An existing file: its absolute path, its name and its size. */
export async function inputFile(given, argument) {
  const file = resolvePath(given, argument);
  let stats;
  try {
    stats = await fs.stat(file);
  } catch {
    throw new InputError(`File not found: ${file}`);
  }
  if (!stats.isFile()) throw new InputError(`Not a file: ${file}`);
  return { path: file, name: path.basename(file), size: stats.size };
}

/** The SHA-256 hash of a file, in hexadecimal, read piece by piece: a file of any size. */
export async function sha256File(file, signal) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file, { signal })) hash.update(chunk);
  return hash.digest('hex');
}

export const sha256Bytes = (bytes) => createHash('sha256').update(bytes).digest('hex');

/**
 * Checks, before a time stamp is spent, that a file can be created in this folder: a
 * test file is created there and removed at once.
 */
export async function checkFolder(dir) {
  const probe = path.join(dir, `.obsignus-${randomBytes(6).toString('hex')}.tmp`);
  try {
    const handle = await fs.open(probe, 'wx');
    await handle.close();
  } catch (error) {
    throw new InputError(`Cannot write in ${dir}: ${error.message}. Give an "output_path" in a folder that can be written. Nothing was time-stamped.`);
  }
  await fs.unlink(probe).catch(() => {});
}

/**
 * Creates the `output_path` of the model, empty, before the time stamp is asked for, and
 * returns its path and its handle. Created exclusively: an existing file is never
 * overwritten, and a refusal comes before any time stamp is spent.
 */
export async function reserveOutput(requested) {
  const target = resolvePath(requested, 'output_path');
  try {
    return { file: target, handle: await fs.open(target, 'wx') };
  } catch (error) {
    if (error.code === 'EEXIST') throw new InputError(`${target} already exists: give another "output_path". Nothing was time-stamped.`);
    if (error.code === 'ENOENT') throw new InputError(`The folder ${path.dirname(target)} does not exist. Nothing was time-stamped.`);
    throw new InputError(`Cannot write ${target}: ${error.message}. Nothing was time-stamped.`);
  }
}

/** Removes the reserved file when no bundle came to fill it. */
export async function discardOutput({ file, handle }) {
  await handle.close().catch(() => {});
  await fs.unlink(file).catch(() => {});
}

/**
 * Writes `data` under `name` in `dir`, never over an existing file: `name (2).zip`, and so
 * on, when the name is taken. Resolves to the path written.
 */
export async function writeNew(dir, name, data) {
  const { name: stem, ext } = path.parse(name);
  for (let n = 1; ; n++) {
    const target = path.join(dir, `${stem}${n === 1 ? '' : ` (${n})`}${ext}`);
    try {
      await fs.writeFile(target, data, { flag: 'wx' });
      return target;
    } catch (error) {
      if (error.code === 'EEXIST') continue;
      // Created by this call, then not filled: a disk full, for example.
      await fs.unlink(target).catch(() => {});
      throw error;
    }
  }
}
