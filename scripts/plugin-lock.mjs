// Writes plugin/package.json and plugin/package-lock.json, which lock the package the plugin starts.
// npm only locks a version it serves already, and the plugin is released together with its package:
// the hash comes from `npm pack`, which builds the archive `npm publish` sends. Run it last, once
// README.md, package.json, bin/ and src/ are final.
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const { name, version, license, bin, engines } = JSON.parse(fs.readFileSync(`${root}/package.json`, 'utf8'));
const [{ integrity }] = JSON.parse(execSync('npm pack --dry-run --json', { cwd: root, encoding: 'utf8' }));

const dependencies = { [name]: version };
// The archive of a scoped package is named without its scope.
const resolved = `https://registry.npmjs.org/${name}/-/${name.split('/').pop()}-${version}.tgz`;
write('package.json', { dependencies });
write('package-lock.json', {
  name: 'plugin',
  lockfileVersion: 3,
  requires: true,
  packages: {
    '': { dependencies },
    // The only entry: the package has no dependency.
    [`node_modules/${name}`]: { version, resolved, integrity, license, bin, engines },
  },
});

function write(file, content) {
  fs.writeFileSync(`${root}/plugin/${file}`, `${JSON.stringify(content, null, 2)}\n`);
}
