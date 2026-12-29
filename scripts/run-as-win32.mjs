// Runs a verify_*.ts file as if on Windows: process.platform is win32 before any app module loads.
// Usage: npx tsx scripts/run-as-win32.mjs scripts/verify/verify_mayhem_full_match.ts
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const target = process.argv[2];
if (!target) { console.error('usage: run-as-win32.mjs <verify file>'); process.exit(2); }
Object.defineProperty(process, 'platform', { value: 'win32', configurable: true });
await import(pathToFileURL(path.resolve(target)).href);
