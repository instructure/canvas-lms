// OpenLMS desktop: one click opens your local Canvas, already signed in.
const {app, BrowserWindow, Menu, dialog, shell} = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const {Stack} = require('./services')

// Where the Canvas checkout lives. Dev: two levels up from this file.
// Packaged app: baked into package.json by scripts/install-app.js.
function resolveRepo() {
  if (process.env.OPENLMS_REPO) return process.env.OPENLMS_REPO
  try {
    const meta = require('../package.json')
    if (meta.openlmsRepo) return meta.openlmsRepo
  } catch {}
  return path.resolve(__dirname, '..', '..')
}

const REPO = resolveRepo()
let logFile
function log(...args) {
  const line = `[${new Date().toISOString()}] ${args.join(' ')}\n`
  process.stdout.write(line)
  if (logFile)
    try {
      fs.appendFileSync(logFile, line)
    } catch {}
}
process.on('unhandledRejection', err => log('unhandled:', err && err.stack ? err.stack : err))

let stack
let splash
let mainWindow
let quitting = false

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.focus()
    }
  })
}

// ---------- window state ----------
const stateFile = () => path.join(app.getPath('userData'), 'window.json')
function loadBounds() {
  try {
    return JSON.parse(fs.readFileSync(stateFile(), 'utf8'))
  } catch {
    return {width: 1360, height: 900}
  }
}
function saveBounds(win) {
  try {
    fs.writeFileSync(stateFile(), JSON.stringify(win.getBounds()))
  } catch {}
}

// ---------- splash ----------
function showSplash() {
  splash = new BrowserWindow({
    width: 460,
    height: 300,
    resizable: false,
    frame: false,
    show: false,
    transparent: false,
    backgroundColor: '#0f1115',
    titleBarStyle: 'hidden',
    webPreferences: {contextIsolation: true, sandbox: true},
  })
  splash.loadFile(path.join(__dirname, 'splash.html'))
  splash.once('ready-to-show', () => splash.show())
}
function status(message, opts = {}) {
  if (!opts.detail) log('status:', message)
  if (splash && !splash.isDestroyed()) {
    splash.webContents
      .executeJavaScript(`window.setStatus(${JSON.stringify(message)}, ${JSON.stringify(opts)})`)
      .catch(() => {})
  }
}

// ---------- main window ----------
function isLocal(url) {
  try {
    return new URL(url).origin === new URL(stack.baseUrl).origin
  } catch {
    return false
  }
}

function createMainWindow() {
  const bounds = loadBounds()
  mainWindow = new BrowserWindow({
    ...bounds,
    minWidth: 900,
    minHeight: 600,
    show: false,
    title: 'OpenLMS',
    backgroundColor: '#ffffff',
    webPreferences: {contextIsolation: true, sandbox: true, spellcheck: true},
  })
  mainWindow.on('close', () => saveBounds(mainWindow))
  mainWindow.on('closed', () => {
    mainWindow = null
  })

  const wc = mainWindow.webContents
  // Links to other sites open in the default browser; Canvas pop-ups stay in-app.
  wc.setWindowOpenHandler(({url}) => {
    if (isLocal(url)) return {action: 'allow'}
    shell.openExternal(url)
    return {action: 'deny'}
  })
  wc.on('will-navigate', (event, url) => {
    if (!isLocal(url)) {
      event.preventDefault()
      shell.openExternal(url)
    }
  })
  // If the Canvas session expired, sign in again silently.
  wc.on('did-navigate', async (_e, url) => {
    if (isLocal(url) && new URL(url).pathname.startsWith('/login')) {
      try {
        await wc.loadURL(await stack.sessionUrl())
      } catch {}
    }
  })
  return mainWindow
}

async function openCanvas() {
  const win = mainWindow || createMainWindow()
  status('Signing you in…')
  await win.loadURL(await stack.sessionUrl())
  win.show()
  if (splash && !splash.isDestroyed()) splash.close()
  splash = null
  if (process.env.OPENLMS_SCREENSHOT) await smokeScreenshot(win, process.env.OPENLMS_SCREENSHOT)
}

// Smoke test: OPENLMS_SCREENSHOT=/path/shot.png [OPENLMS_SCREENSHOT_PATH=/courses] npm start
// loads the page, saves a screenshot and quits.
async function smokeScreenshot(win, file) {
  const extra = process.env.OPENLMS_SCREENSHOT_PATH
  if (extra) await win.loadURL(`${stack.baseUrl}${extra}`)
  await new Promise(r => setTimeout(r, Number(process.env.OPENLMS_SCREENSHOT_DELAY || 6000)))
  const image = await win.webContents.capturePage()
  fs.writeFileSync(file, image.toPNG())
  log(`screenshot saved to ${file} (${win.webContents.getURL()})`)
  app.quit()
}

// ---------- menu ----------
function buildMenu() {
  const template = [
    {
      label: app.name,
      submenu: [
        {role: 'about'},
        {type: 'separator'},
        {label: 'Open Data Folder', click: () => shell.openPath(stack.home)},
        {label: 'Open Logs', click: () => shell.openPath(stack.logDir)},
        {label: 'Restart Canvas', click: restartCanvas},
        {type: 'separator'},
        {role: 'hide'},
        {role: 'hideOthers'},
        {role: 'unhide'},
        {type: 'separator'},
        {role: 'quit'},
      ],
    },
    {role: 'editMenu'},
    {
      label: 'View',
      submenu: [
        {
          label: 'Dashboard',
          accelerator: 'CmdOrCtrl+Shift+H',
          click: () => mainWindow?.loadURL(`${stack.baseUrl}/`),
        },
        {
          label: 'Calendar',
          accelerator: 'CmdOrCtrl+Shift+C',
          click: () => mainWindow?.loadURL(`${stack.baseUrl}/calendar`),
        },
        {type: 'separator'},
        {role: 'reload'},
        {role: 'forceReload'},
        {role: 'toggleDevTools'},
        {type: 'separator'},
        {role: 'resetZoom'},
        {role: 'zoomIn'},
        {role: 'zoomOut'},
        {type: 'separator'},
        {role: 'togglefullscreen'},
      ],
    },
    {
      label: 'Go',
      submenu: [
        {
          label: 'Back',
          accelerator: 'CmdOrCtrl+[',
          click: () => mainWindow?.webContents.navigationHistory.goBack(),
        },
        {
          label: 'Forward',
          accelerator: 'CmdOrCtrl+]',
          click: () => mainWindow?.webContents.navigationHistory.goForward(),
        },
      ],
    },
    {role: 'windowMenu'},
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

async function restartCanvas() {
  if (!mainWindow) return
  mainWindow.hide()
  showSplash()
  await stack.stop()
  await boot()
}

// ---------- lifecycle ----------
async function boot() {
  try {
    if (!stack.isSetUp()) {
      const {response} = await dialog.showMessageBox({
        type: 'info',
        message: 'Set up OpenLMS',
        detail:
          'OpenLMS needs a one-time setup: it installs Homebrew packages, Ruby gems and Node packages, ' +
          'creates your local database and builds the web app. This takes 15-40 minutes.',
        buttons: ['Set Up Now', 'Quit'],
        defaultId: 0,
      })
      if (response !== 0) return app.quit()
      status('Setting up (first launch only)…', {long: true})
      await stack.runSetup(line => status(line, {detail: true}))
    }
    await stack.start()
    await openCanvas()
  } catch (err) {
    log('boot failed:', err && err.stack ? err.stack : err)
    status(String(err.message || err), {error: true})
    const {response} = await dialog.showMessageBox({
      type: 'error',
      message: 'OpenLMS could not start',
      detail: `${err.message || err}\n\nLogs: ${stack.logDir}`,
      buttons: ['Open Logs', 'Quit'],
    })
    if (response === 0) shell.openPath(stack.logDir)
    app.quit()
  }
}

app.setName('OpenLMS')
app.whenReady().then(async () => {
  showSplash()
  try {
    stack = new Stack(REPO, {onStatus: status})
    logFile = require('node:path').join(stack.logDir, 'desktop.log')
    log(`OpenLMS ${app.getVersion()} starting; repo=${REPO}`)
  } catch (err) {
    dialog.showErrorBox(
      'OpenLMS',
      `Could not read the OpenLMS environment in ${REPO}:\n${err.message}`,
    )
    return app.quit()
  }
  buildMenu()
  await boot()
})

app.on('activate', () => {
  if (mainWindow) return mainWindow.show()
  // Window was closed but Canvas is still running: reopen it.
  if (stack && !splash)
    openCanvas().catch(err => dialog.showErrorBox('OpenLMS', String(err.message || err)))
})

// Closing the window keeps the app (and Canvas) running, like other Mac apps.
app.on('window-all-closed', () => {})

app.on('before-quit', event => {
  if (quitting || !stack) return
  event.preventDefault()
  quitting = true
  if (mainWindow) saveBounds(mainWindow)
  stack.stop().finally(() => app.exit(0))
})
