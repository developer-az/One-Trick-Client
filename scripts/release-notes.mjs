// Release helpers for the beta workflow.
//   node scripts/release-notes.mjs parse-tag <tag>     -> prints "version=..\ntitle=..\nlabel=.." (fails on a bad tag)
//   node scripts/release-notes.mjs notes <version> [changelog=CHANGELOG.md] -> prints the "## <version>" section body
import fs from 'fs';

export function parseBetaTag(tag) {
  const m = /^v(\d+\.\d+\.\d+)-beta\.(\d+)$/.exec(tag);
  if (!m) return null;
  return { version: `${m[1]}-beta.${m[2]}`, title: `One Trick ${m[1]} Beta ${m[2]}`, label: `beta.${m[2]}` };
}

export function changelogSection(text, version) {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((l) => l.trim() === `## ${version}`);
  if (start < 0) return null;
  let end = lines.findIndex((l, i) => i > start && /^## /.test(l));
  if (end < 0) end = lines.length;
  const body = lines.slice(start + 1, end).join('\n').trim();
  return body.length > 0 ? body : null;
}

if (process.argv[1]?.endsWith('release-notes.mjs')) {
  const [cmd, arg, file = 'CHANGELOG.md'] = process.argv.slice(2);
  if (cmd === 'parse-tag') {
    const r = parseBetaTag(arg ?? '');
    if (!r) {
      console.error(`tag "${arg}" is not vX.Y.Z-beta.N`);
      process.exit(1);
    }
    console.log(`version=${r.version}\ntitle=${r.title}\nlabel=${r.label}`);
  } else if (cmd === 'notes') {
    const s = changelogSection(fs.readFileSync(file, 'utf8'), arg ?? '');
    if (s === null) {
      console.error(`no "## ${arg}" section in ${file}`);
      process.exit(3);
    }
    console.log(s);
  }
}
