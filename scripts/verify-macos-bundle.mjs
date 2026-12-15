import { execFileSync } from 'node:child_process';
import path from 'node:path';

const [target, bundle] = process.argv.slice(2);
const expected = new Map([
  ['aarch64-apple-darwin', 'arm64'],
  ['x86_64-apple-darwin', 'x86_64'],
]).get(target);
if (process.platform !== 'darwin' || !expected || !bundle) {
  throw new Error('On macOS, supply the Rust target and path to DepDoodle.app');
}

const executables = path.resolve(bundle, 'Contents/MacOS');
for (const name of ['depdoodle', 'depdoodle-d2']) {
  execFileSync('/usr/bin/lipo', [path.join(executables, name), '-verify_arch', expected]);
}
console.log(`Verified ${expected} support in DepDoodle and its D2 helper.`);

// An Intel Node process under Rosetta also reports x64. Never probe by
// launching an Intel executable on Apple Silicon, even when Rosetta is present.
const translated = execFileSync('/usr/sbin/sysctl', ['-in', 'sysctl.proc_translated'], {
  encoding: 'utf8',
}).trim() === '1';
const host = process.arch === 'x64' ? 'x86_64' : process.arch;
if (translated || host !== expected) {
  console.log('Skipping D2 execution because this is not a native build for this host.');
} else {
  const result = execFileSync(path.join(executables, 'depdoodle-d2'), [], {
    input: 'Start -> Finish\n', encoding: 'utf8', timeout: 35000,
  });
  const { diagram } = JSON.parse(result);
  if (diagram.shapes.length !== 2 || diagram.connections.length !== 1) {
    throw new Error('Unexpected D2 output for a two-node graph');
  }
  console.log(`Native ${expected} D2 routing passed.`);
}
