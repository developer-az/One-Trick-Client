// Writes build-scratch.json: package.json's electron-builder config with the
// beta overrides. Same transformation as the inline `node -e` in
// scripts/package-test-build.ps1 (zip + nsis, ffmpeg excluded, testBuildLabel +
// overlayBackend stamped via extraMetadata); used by the release-beta workflow.
// Usage: node scripts/write-beta-config.mjs <label> <version> [backend=native] [out=build-scratch.json]
import fs from 'fs';

const [label, version, backend = 'native', out = 'build-scratch.json'] = process.argv.slice(2);
if (!label || !version) {
  console.error('usage: write-beta-config.mjs <label> <version> [backend] [out]');
  process.exit(2);
}
const p = JSON.parse(fs.readFileSync('package.json', 'utf8'));
const b = { ...p.build };
b.win = { ...b.win, target: ['zip', 'nsis'] };
b.extraResources = (b.extraResources || []).filter((r) => !(r.from || '').includes('ffmpeg'));
b.extraMetadata = { testBuildLabel: label, overlayBackend: backend, version };
fs.writeFileSync(out, JSON.stringify(b, null, 2));
console.log(`wrote ${out}: version ${version}, label ${label}, backend ${backend}`);
