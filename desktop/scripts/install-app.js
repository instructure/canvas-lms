#!/usr/bin/env node
// Builds OpenLMS.app, points it at this checkout, installs it into
// ~/Applications and (unless OPENLMS_NO_DOCK=1) pins it to the Dock.
//
//   npm run install-app
const {execFileSync} = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const desktop = path.resolve(__dirname, '..')
const repo = path.resolve(desktop, '..')
const run = (cmd, args, opts = {}) =>
  execFileSync(cmd, args, {stdio: 'inherit', cwd: desktop, ...opts})

// 1. stage the app (no runtime dependencies) with the repo path baked in
const stage = path.join(desktop, 'dist', 'stage')
fs.rmSync(path.join(desktop, 'dist'), {recursive: true, force: true})
fs.mkdirSync(stage, {recursive: true})
fs.cpSync(path.join(desktop, 'src'), path.join(stage, 'src'), {recursive: true})
const meta = JSON.parse(fs.readFileSync(path.join(desktop, 'package.json'), 'utf8'))
const electronVersion = require(path.join(desktop, 'node_modules/electron/package.json')).version
fs.writeFileSync(
  path.join(stage, 'package.json'),
  JSON.stringify(
    {
      name: meta.name,
      productName: meta.productName,
      version: meta.version,
      main: meta.main,
      openlmsRepo: repo,
    },
    null,
    2,
  ),
)

// 2. wrap it in Electron.app -> OpenLMS.app
run('npx', [
  '@electron/packager',
  stage,
  'OpenLMS',
  '--platform=darwin',
  `--arch=${process.arch}`,
  `--electron-version=${electronVersion}`,
  '--icon=build/icon.icns',
  '--app-bundle-id=dev.openlms.desktop',
  '--app-category-type=public.app-category.education',
  '--asar',
  '--overwrite',
  '--out=dist',
])
const built = path.join(desktop, 'dist', `OpenLMS-darwin-${process.arch}`, 'OpenLMS.app')
if (!fs.existsSync(built)) throw new Error('packager did not produce OpenLMS.app')

// 3. ad-hoc sign so Apple Silicon runs the modified bundle without complaint
run('codesign', ['--force', '--deep', '--sign', '-', built])

// 4. install
const appsDir = path.join(os.homedir(), 'Applications')
fs.mkdirSync(appsDir, {recursive: true})
const target = path.join(appsDir, 'OpenLMS.app')
fs.rmSync(target, {recursive: true, force: true})
run('ditto', [built, target])
console.log(`[openlms] installed ${target}`)

// 5. pin to the Dock once
if (process.env.OPENLMS_NO_DOCK !== '1') {
  const dock = execFileSync('defaults', ['read', 'com.apple.dock', 'persistent-apps'], {
    encoding: 'utf8',
  })
  if (!dock.includes('OpenLMS.app')) {
    const entry =
      '<dict><key>tile-data</key><dict><key>file-data</key><dict>' +
      `<key>_CFURLString</key><string>file://${encodeURI(target)}/</string>` +
      '<key>_CFURLStringType</key><integer>15</integer></dict></dict></dict>'
    run('defaults', ['write', 'com.apple.dock', 'persistent-apps', '-array-add', entry])
    run('killall', ['Dock'])
    console.log('[openlms] pinned OpenLMS to the Dock')
  }
}
