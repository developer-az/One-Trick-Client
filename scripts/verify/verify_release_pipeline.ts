// Static checks for the beta release pipeline and the in-place installer upgrade.
// No network, no Windows needed. Run: npx --yes tsx scripts/verify/verify_release_pipeline.ts
import { createRequire } from 'module';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import { pathToFileURL } from 'url';

const nodeRequire = createRequire(path.join(process.cwd(), 'package.json'));
const yaml = nodeRequire('js-yaml') as { load: (s: string) => unknown };

let failures = 0;
function ok(cond: unknown, msg: string): void {
    if (!cond) {
        failures++;
        console.error('FAIL', msg);
    }
}
const read = (f: string): string => fs.readFileSync(f, 'utf8');
type Obj = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** GitHub filter-pattern subset: * = any but '/', ** = anything, ? = one char. */
function globToRe(g: string): RegExp {
    const esc = g.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '@@DS@@').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]').replace(/@@DS@@/g, '.*');
    return new RegExp(`^${esc}$`);
}
/** Positive patterns include, later '!' patterns exclude (GitHub semantics). */
function tagTriggers(patterns: string[], tag: string): boolean {
    ok(patterns.length > 0 && !patterns[0].startsWith('!'), 'a negative tag pattern needs a preceding positive one');
    let hit = false;
    for (const p of patterns) {
        const neg = p.startsWith('!');
        if (globToRe(neg ? p.slice(1) : p).test(tag)) hit = !neg;
    }
    return hit;
}
function stepsOf(job: Obj): Obj[] {
    return (job.steps ?? []) as Obj[];
}
function allRun(job: Obj): string {
    return stepsOf(job).map((s) => String(s.run ?? '')).join('\n');
}

async function main(): Promise<void> {
    const pkg = JSON.parse(read('package.json')) as Obj;
    const build = pkg.build as Obj;
    const stable = yaml.load(read('.github/workflows/release.yml')) as Obj;
    const betaText = read('.github/workflows/release-beta.yml');
    const beta = yaml.load(betaText) as Obj;
    yaml.load(read('.github/workflows/ci.yml'));
    // js-yaml parses the bare key `on` as the boolean true under YAML 1.1.
    const onOf = (w: Obj): Obj => (w.on ?? w[true as unknown as string]) as Obj;

    // ---- triggers: beta tags -> beta workflow only; stable tags -> stable only ----
    const stablePatterns = onOf(stable).push.tags as string[];
    const betaPatterns = onOf(beta).push.tags as string[];
    const betaTags = ['v1.8.0-beta.7', 'v1.9.0-beta.1', 'v2.0.0-beta.12'];
    const stableTags = ['v1.8.0', 'v1.7.1', 'v2.0.0'];
    for (const t of betaTags) {
        ok(tagTriggers(betaPatterns, t), `release-beta.yml must trigger on ${t}`);
        ok(!tagTriggers(stablePatterns, t), `release.yml must NOT trigger on beta tag ${t}`);
    }
    for (const t of stableTags) {
        ok(!tagTriggers(betaPatterns, t), `release-beta.yml must not trigger on stable tag ${t}`);
        ok(tagTriggers(stablePatterns, t), `release.yml must still trigger on ${t}`);
    }
    ok(!onOf(beta).push.branches, 'beta workflow is tag-triggered only');
    ok(!onOf(beta).workflow_dispatch && !onOf(beta).pull_request, 'beta workflow has no other triggers');
    // Belt and braces: even if the filter is edited, the stable jobs skip betas.
    for (const [name, job] of Object.entries(stable.jobs as Obj)) {
        ok(String((job as Obj).if ?? '').includes("-beta."), `release.yml job ${name} must skip -beta. tags`);
    }

    // ---- hands-off: no approvals, no environments, only GITHUB_TOKEN ----
    for (const [label, wf] of [['release-beta.yml', beta], ['release.yml', stable]] as const) {
        ok((wf.permissions as Obj)?.contents === 'write', `${label}: permissions.contents must be write`);
        for (const [name, job] of Object.entries(wf.jobs as Obj)) {
            ok(!(job as Obj).environment, `${label} job ${name}: no environment (approval gate)`);
        }
    }
    const secretRefs = [...betaText.matchAll(/secrets\.([A-Z0-9_]+)/g)].map((m) => m[1]);
    ok(secretRefs.length > 0 && secretRefs.every((s) => s === 'GITHUB_TOKEN'), `beta workflow uses only GITHUB_TOKEN (found ${secretRefs.join(',')})`);
    ok(!/workflow_run|pull_request_target/.test(betaText), 'beta workflow has no indirect triggers');

    // ---- the beta build mirrors scripts/package-test-build.ps1 ----
    const jobs = beta.jobs as Obj;
    const win = Object.values(jobs).find((j) => String((j as Obj)['runs-on']).startsWith('windows')) as Obj | undefined;
    ok(win, 'a windows runner job packages the installer');
    const native = Object.values(jobs).find((j) => String((j as Obj)['runs-on']).startsWith('ubuntu')) as Obj | undefined;
    ok(native && allRun(native).includes('build:keyhook') && allRun(native).includes('build:presenter'), 'native helpers are cross-compiled (keyhook + presenter)');
    ok(native && allRun(native).includes('gcc-mingw-w64-x86-64'), 'native job installs mingw');
    ok(win && (win.needs === 'native-helpers' || (win.needs as string[])?.includes?.('native-helpers')), 'packaging job needs the native helpers');
    const winRun = win ? allRun(win) : '';
    ok(winRun.includes('npm run build') && winRun.includes('npm run electron:build'), 'beta builds the app and the electron main');
    ok(/write-beta-config\.mjs[^\n]*native/.test(winRun), 'beta config stamps the native overlay backend');
    ok(/electron-builder --config build-scratch\.json --win zip nsis/.test(winRun), 'beta builds zip + NSIS from the scratch config');
    ok(winRun.includes('--publish never'), 'electron-builder does not publish itself');
    ok(winRun.includes('verify:packaging') && winRun.includes('verify_release_pipeline.ts'), 'beta runs the packaging and pipeline checks');
    ok(/ffmpeg\.exe must not ship/.test(winRun), 'beta asserts ffmpeg is not packaged');
    ok(winRun.includes('overlayBackend') && winRun.includes('app.asar'), 'beta asserts the packaged package.json is stamped');
    ok(winRun.includes('gh release create') && winRun.includes('--prerelease') && winRun.includes('--latest=false'), 'publishes a pre-release that is never "latest"');
    ok(/--title "\$TITLE"/.test(winRun) && /--notes-file/.test(winRun), 'release title and notes come from the tag/CHANGELOG');
    ok(winRun.includes('Setup.$VERSION.exe') && winRun.includes('One.Trick.$VERSION.zip'), 'installer and zip are the published assets');
    ok(stepsOf(win ?? {}).some((s) => String(s.uses ?? '').startsWith('actions/download-artifact')), 'packaging job downloads the helper artifact');
    ok(!/draft:\s*true|--draft/.test(betaText), 'beta release is not a draft (hands-off)');

    const ps1 = read('scripts/package-test-build.ps1');
    ok(ps1.includes('build:presenter') && ps1.includes('overlayBackend') && ps1.includes('presenter.log'), 'package-test-build.ps1 fallback intact');
    ok(ps1.includes("ffmpeg") && ps1.includes("'zip','nsis'") && ps1.includes('testBuildLabel'), 'ps1 scratch config: no ffmpeg, zip+nsis, label');
    ok(ps1.includes('gh release create'), 'ps1 fallback still publishes');

    // write-beta-config.mjs produces what the ps1 inline script describes
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'otbeta-'));
    try {
        const out = path.join(tmp, 'scratch.json');
        execFileSync(process.execPath, ['scripts/write-beta-config.mjs', 'beta.7', '1.8.0-beta.7', 'native', out], { stdio: 'pipe' });
        const cfg = JSON.parse(read(out)) as Obj;
        ok(JSON.stringify(cfg.win.target) === '["zip","nsis"]', 'scratch config targets zip + nsis');
        ok(!(cfg.extraResources as Obj[]).some((r) => String(r.from).includes('ffmpeg')), 'scratch config drops ffmpeg');
        ok((cfg.extraResources as Obj[]).some((r) => String(r.from).includes('onetrick-presenter.exe')), 'scratch config keeps the presenter');
        ok((cfg.extraResources as Obj[]).some((r) => String(r.from).includes('onetrick-keys.exe')), 'scratch config keeps the keyhook');
        ok(cfg.extraMetadata.overlayBackend === 'native' && cfg.extraMetadata.testBuildLabel === 'beta.7' && cfg.extraMetadata.version === '1.8.0-beta.7', 'scratch config stamps backend, label, version');
        ok(cfg.appId === build.appId && cfg.productName === build.productName && JSON.stringify(cfg.nsis) === JSON.stringify(build.nsis), 'scratch config keeps appId/productName/nsis identical to package.json');
    } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
    }

    // ---- tag parsing and notes ----
    const rn = (await import(pathToFileURL(path.resolve('scripts/release-notes.mjs')).href)) as {
        parseBetaTag: (t: string) => { version: string; title: string; label: string } | null;
        changelogSection: (text: string, v: string) => string | null;
    };
    const t7 = rn.parseBetaTag('v1.8.0-beta.7');
    ok(t7?.version === '1.8.0-beta.7' && t7.title === 'One Trick 1.8.0 Beta 7', 'tag v1.8.0-beta.7 -> title "One Trick 1.8.0 Beta 7"');
    ok(rn.parseBetaTag('v1.8.0') === null && rn.parseBetaTag('v1.8.0-beta.x') === null && rn.parseBetaTag('v1.8-beta.1') === null, 'malformed beta tags are rejected');
    const changelog = read('CHANGELOG.md');
    const top = /^## (\S+)/m.exec(changelog)?.[1] ?? '';
    ok(top.length > 0 && !!rn.changelogSection(changelog, top), 'newest CHANGELOG section parses and is non-empty');
    ok(rn.changelogSection('# C\n\n## 1.0.0-beta.2\n\n- a\n\n## 1.0.0-beta.1\n\n- b\n', '1.0.0-beta.1') === '- b', 'section extraction stops at the next heading');
    const pv = pkg.version as string;
    if (/-beta\.\d+$/.test(pv)) {
        ok(changelog.includes(`## ${pv}`) || /^## \d+\.\d+\.\d+-beta\.\d+/m.test(changelog), 'CHANGELOG has a beta section');
    }
    if (changelog.includes('BETA-7-VISUAL-POLISH-PLACEHOLDER')) {
        console.warn('WARN CHANGELOG still carries the visual-polish placeholder (fine until the tag is cut)');
    }

    // ---- in-place NSIS upgrade ----
    const nsis = build.nsis as Obj;
    ok(build.appId === 'com.onetrick.app', 'appId is stable (NSIS GUID and the uninstall key derive from it)');
    ok(build.productName === 'One Trick', 'productName is stable (default install dir is %LOCALAPPDATA%\\Programs\\<productName>)');
    ok(nsis.guid === undefined && nsis.installerSidebar === undefined, 'no custom NSIS guid (a new GUID would create a second install)');
    ok(nsis.perMachine === false && nsis.allowElevation === false && nsis.oneClick === false, 'per-user, no elevation, assisted installer');
    ok(nsis.allowToChangeInstallationDirectory === true, 'install dir is the remembered InstallLocation (user may keep it)');
    ok(nsis.createDesktopShortcut === true && nsis.createStartMenuShortcut === true && nsis.shortcutName === 'One Trick', 'shortcuts are recreated under one stable name');
    ok(nsis.menuCategory === undefined, 'no Start menu folder (a changed folder strands the old one)');
    ok(nsis.deleteAppDataOnUninstall !== true, 'upgrade must never delete settings/match history');
    ok(nsis.artifactName === 'One.Trick.Setup.${version}.${ext}', 'installer asset name One.Trick.Setup.<version>.exe');
    ok(build.win.artifactName === 'One.Trick.${version}.${ext}', 'zip asset name One.Trick.<version>.zip');
    ok(build.win.requestedExecutionLevel === 'asInvoker', 'asInvoker');
    ok(nsis.include === 'build/installer.nsh', 'custom NSIS include wired');
    const ebVersion = JSON.parse(read('node_modules/app-builder-lib/package.json')).version as string;
    ok(/^26\./.test(ebVersion), `installed app-builder-lib is 26.x (checked against, found ${ebVersion})`);
    const tpl = 'node_modules/app-builder-lib/templates/nsis';
    const gate = read(`${tpl}/include/allowOnlyOneInstallerInstance.nsh`);
    ok(gate.includes('!ifmacrodef customCheckAppRunning'), 'installed electron-builder honours the customCheckAppRunning override');
    ok(read(`${tpl}/uninstaller.nsh`).includes('CHECK_APP_RUNNING'), 'uninstaller shares the same running-app check');
    const util = read(`${tpl}/include/installUtil.nsh`);
    ok(/uninstallOldVersion/.test(util) && util.includes('InstallLocation'), 'installer uninstalls the previous version and reuses InstallLocation');
    const nsh = read('build/installer.nsh');
    const macro = /!macro customCheckAppRunning([\s\S]*?)!macroend/.exec(nsh)?.[1] ?? '';
    ok(macro.length > 0, 'installer.nsh defines customCheckAppRunning');
    ok(!/MessageBox/i.test(macro), 'closing the running app never prompts');
    const gracefulAt = macro.indexOf('taskkill /im "${APP_EXECUTABLE_FILENAME}"');
    const forceAt = macro.indexOf('taskkill /f /im "${APP_EXECUTABLE_FILENAME}"');
    ok(gracefulAt >= 0 && forceAt > gracefulAt && /Sleep\s+\d+/.test(macro.slice(gracefulAt, forceAt)), 'graceful close first, pause, then force');
    ok(macro.includes('/im "onetrick-presenter.exe"') && macro.includes('/im "onetrick-keys.exe"'), 'helper processes are stopped so resources\\*.exe are not locked');
    ok((macro.match(/\/fi "USERNAME eq %USERNAME%"/g) ?? []).length === (macro.match(/taskkill/g) ?? []).length, 'every taskkill is limited to the current user');
    ok(build.win.executableName === 'OneTrick', 'executable name the installer closes matches win.executableName');
    ok(!/RMDir \/r "\$INSTDIR/.test(nsh), 'installer.nsh never wipes the install dir itself');
    ok(/Delete "\$DESKTOP\\OneTrickLink\.lnk"/.test(nsh) && nsh.includes('Pyke Dominator'), 'stale shortcut cleanup retained');

    // ---- updater: none exists, so betas cannot move stable users and need no latest.yml ----
    const deps = { ...(pkg.dependencies as Obj), ...(pkg.devDependencies as Obj) };
    ok(!('electron-updater' in deps), 'electron-updater is not a dependency (if added, betas need an update channel and latest.yml)');
    const electronSrc = fs.readdirSync('electron').filter((f) => f.endsWith('.ts')).map((f) => read(`electron/${f}`)).join('\n');
    ok(!/autoUpdater|electron-updater/.test(electronSrc), 'no auto-update code in electron/');
    ok(build.publish === undefined, 'no build.publish provider (stable users are never offered a beta)');

    // ---- the stable path stays buildable ----
    const stableRun = Object.values(stable.jobs as Obj).map((j) => allRun(j as Obj)).join('\n');
    ok(stableRun.includes('build:presenter'), 'stable job builds the presenter that extraResources ships');
    ok(/npx electron-builder --publish never --win zip nsis/.test(stableRun), 'stable build command unchanged');

    if (failures > 0) {
        console.error(`${failures} check(s) failed`);
        process.exit(1);
    }
    console.log('verify_release_pipeline: all checks passed');
}

void main();
