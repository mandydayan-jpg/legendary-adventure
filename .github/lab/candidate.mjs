// Puts the version that is being tried over the released one, on this machine only.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const git = (...args) => execFileSync('git', args, { stdio: 'inherit' });
execFileSync('tar', ['-xzf', '.github/lab/candidate.tgz'], { stdio: 'inherit' });
git('add', '-A', 'jarvis');
git('-c', 'user.name=lab', '-c', 'user.email=lab@example.com', 'commit', '-q', '-m', 'candidate');
for (const type of ['zip', 'tar.gz']) git('archive', '--prefix=legendary-adventure-lab/', `--output=candidate.${type}`, 'HEAD');
// The installers take this copy instead of the released one.
for (const [file, type] of [['jarvis/install/Jarvis-Install.bat', 'zip'], ['jarvis/install/mac.sh', 'tar.gz']]) {
  const text = readFileSync(file, 'latin1');
  const changed = text.replace(new RegExp(`https://github\\.com/\\S+\\.${type.replace('.', '\\.')}`), pathToFileURL(path.resolve(`candidate.${type}`)).href);
  if (changed === text) throw new Error(`no address in ${file}`);
  writeFileSync(file, changed, 'latin1');
}
