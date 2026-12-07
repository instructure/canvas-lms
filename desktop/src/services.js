// OpenLMS desktop: starts and stops the local Canvas stack.
//
// Each service is `script/openlms/run <name>` in the repo, which execs the real
// process (postgres, redis-server, puma, delayed_job). We put each one in its
// own process group so quitting the app can stop it cleanly.
//
// If a service's port is already open when the app starts (for example you
// ran script/openlms/run by hand), we use it as-is and leave it running on quit.

const {spawn, execFileSync} = require('node:child_process')
const fs = require('node:fs')
const net = require('node:net')
const path = require('node:path')

/** Load the environment that script/openlms/env.sh produces. GUI apps on
 * macOS start with a bare PATH, so we cannot rely on the login shell. */
function loadEnv(repo) {
  const out = execFileSync('/bin/bash', ['-c', 'source script/openlms/env.sh && env -0'], {
    cwd: repo,
    env: {
      HOME: process.env.HOME,
      USER: process.env.USER,
      PATH: '/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin',
    },
    encoding: 'utf8',
    maxBuffer: 4 * 1024 * 1024,
  })
  const env = {}
  for (const line of out.split('\0')) {
    const i = line.indexOf('=')
    if (i > 0) env[line.slice(0, i)] = line.slice(i + 1)
  }
  return env
}

function portOpen(port, host = '127.0.0.1') {
  return new Promise(resolve => {
    const sock = net.connect({port: Number(port), host})
    sock.once('connect', () => {
      sock.destroy()
      resolve(true)
    })
    sock.once('error', () => resolve(false))
    sock.setTimeout(500, () => {
      sock.destroy()
      resolve(false)
    })
  })
}

async function waitFor(check, {timeoutMs, intervalMs = 500, what}) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await check()) return
    await new Promise(r => setTimeout(r, intervalMs))
  }
  throw new Error(`${what} did not come up within ${Math.round(timeoutMs / 1000)}s`)
}

async function httpOk(url) {
  try {
    const res = await fetch(url, {signal: AbortSignal.timeout(3000)})
    return res.ok
  } catch {
    return false
  }
}

class Stack {
  constructor(repo, {onStatus = () => {}} = {}) {
    this.repo = repo
    this.onStatus = onStatus
    this.env = loadEnv(repo)
    this.home = this.env.OPENLMS_HOME
    this.logDir = path.join(this.home, 'logs')
    fs.mkdirSync(this.logDir, {recursive: true})
    this.children = new Map() // name -> ChildProcess
    this.ports = {
      postgres: this.env.OPENLMS_PG_PORT,
      redis: this.env.OPENLMS_REDIS_PORT,
      web: this.env.OPENLMS_WEB_PORT,
    }
    this.baseUrl = `http://localhost:${this.ports.web}`
  }

  /** True when the one-time setup (script/openlms/setup) has completed. */
  isSetUp() {
    return (
      fs.existsSync(path.join(this.home, 'secrets.env')) &&
      fs.existsSync(path.join(this.home, 'tokens', 'desktop.token')) &&
      fs.existsSync(path.join(this.repo, 'public', 'dist', 'webpack-dev')) &&
      fs.existsSync(path.join(this.repo, 'config', 'database.yml'))
    )
  }

  /** Run script/openlms/setup, streaming its output line by line. */
  runSetup(onLine) {
    return new Promise((resolve, reject) => {
      const child = spawn(path.join(this.repo, 'script/openlms/setup'), ['all'], {
        cwd: this.repo,
        env: this.env,
      })
      const log = fs.createWriteStream(path.join(this.logDir, 'setup.log'), {flags: 'a'})
      const feed = buf => {
        log.write(buf)
        for (const line of buf.toString().split('\n')) if (line.trim()) onLine(line)
      }
      child.stdout.on('data', feed)
      child.stderr.on('data', feed)
      child.on('exit', code => {
        log.end()
        code === 0
          ? resolve()
          : reject(new Error(`setup failed (exit ${code}); see ${this.logDir}/setup.log`))
      })
    })
  }

  spawnService(name) {
    const out = fs.openSync(path.join(this.logDir, `${name}.log`), 'a')
    const child = spawn(path.join(this.repo, 'script/openlms/run'), [name], {
      cwd: this.repo,
      env: this.env,
      detached: true, // own process group, so we can signal the whole tree
      stdio: ['ignore', out, out],
    })
    child.on('exit', (code, signal) => {
      this.children.delete(name)
      if (!this.stopping) this.onStatus(`${name} stopped (${signal || code})`, {error: true})
    })
    this.children.set(name, child)
  }

  async ensure(name, label, timeoutMs) {
    if (await portOpen(this.ports[name])) return false
    this.onStatus(`Starting ${label}…`)
    this.spawnService(name)
    await waitFor(() => portOpen(this.ports[name]), {timeoutMs, what: label})
    return true
  }

  async start() {
    this.stopping = false
    await Promise.all([
      this.ensure('postgres', 'database', 60_000),
      this.ensure('redis', 'cache', 30_000),
    ])
    const ownWeb = await this.ensure('web', 'Canvas', 180_000)
    // Only run our own job worker when we also own the web server.
    if (ownWeb && !this.children.has('jobs')) {
      this.onStatus('Starting background jobs…')
      this.spawnService('jobs')
    }
    this.onStatus('Waiting for Canvas to answer…')
    await waitFor(() => httpOk(`${this.baseUrl}/health_check`), {
      timeoutMs: 180_000,
      intervalMs: 1000,
      what: 'Canvas',
    })
  }

  /** API token for the local learner, written by script/openlms/ensure_tokens.rb. */
  desktopToken() {
    return fs.readFileSync(path.join(this.home, 'tokens', 'desktop.token'), 'utf8').trim()
  }

  /** Exchange the API token for a one-time URL that starts a browser session. */
  async sessionUrl(returnTo = `${this.baseUrl}/`) {
    const res = await fetch(
      `${this.baseUrl}/login/session_token?return_to=${encodeURIComponent(returnTo)}`,
      {
        // Node's fetch sends "Accept-Language: *", which Canvas would remember as your language.
        headers: {
          Authorization: `Bearer ${this.desktopToken()}`,
          'Accept-Language': 'en-US,en;q=0.9',
        },
      },
    )
    if (!res.ok) throw new Error(`auto sign-in failed (${res.status})`)
    return (await res.json()).session_url
  }

  /** Stop the services we started, newest first. Postgres gets SIGINT (fast shutdown). */
  async stop() {
    this.stopping = true
    const order = ['web', 'jobs', 'redis', 'postgres']
    for (const name of order) {
      const child = this.children.get(name)
      if (!child) continue
      const signal = name === 'postgres' ? 'SIGINT' : 'SIGTERM'
      const exited = new Promise(r => child.once('exit', r))
      try {
        process.kill(-child.pid, signal)
      } catch {
        /* already gone */
      }
      const timer = setTimeout(() => {
        try {
          process.kill(-child.pid, 'SIGKILL')
        } catch {}
      }, 10_000)
      await exited
      clearTimeout(timer)
    }
  }
}

module.exports = {Stack}
