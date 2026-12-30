// Desktop check of the account lists with invented accounts, a local stand-in for every host and a simulated agent.
// node run.mjs <empty folder> [case filter]
import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import path from 'node:path'
import tls from 'node:tls'
import { createInterface } from 'node:readline'
import { createRequire } from 'node:module'

const repo = process.cwd()
const require = createRequire(path.join(repo, 'package.json'))
const { chromium } = require('playwright-core')
const [root, only = '.'] = process.argv.slice(2)
const win = process.platform === 'win32'
const H = 36e5
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (f, ms = 15000) => { const end = Date.now() + ms; for (;;) { const v = await f(); if (v) return v; if (Date.now() > end) return null; await wait(60) } }
const lines = []
const log = (...x) => { const l = x.map((v) => (typeof v === 'string' ? v : JSON.stringify(v))).join(' '); lines.push(l); console.log(l) }
const names = ['mia.torres', 'theo.lang', 'sam.reed', 'ava.stone', 'noah.finch', 'lena.voss', 'omar.diaz', 'ivy.chen', 'jude.park', 'nora.blum', 'finn.wolf', 'kira.hale', 'otto.lund', 'zoe.marsh']
const all = names.map((_, i) => `c${String(i).padStart(2, '0')}`)
let ids = all, inUse = 'c11'
const NAME = '[a-z]+\\.[a-z]+@'
fs.mkdirSync(path.join(root, 'shots'), { recursive: true })
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-keyout', path.join(root, 'k.pem'), '-out', path.join(root, 'c.pem'), '-subj', '/CN=check'], { stdio: 'ignore' })

// Every host answers here. Saved accounts' numbers wait until a case lets them through.
const gate = { open: false, answered: 0, log: [] }
const other = new Set()
async function answer(host, req, res) {
  const send = (code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)) }
  const id = /made-up-(c\d\d)/.exec(String(req.headers.authorization ?? ''))?.[1]
  if (host !== 'api.anthropic.com' || !req.url.startsWith('/api/oauth/usage') || !id) { other.add(host); return send(503, {}) }
  const i = ids.indexOf(id)
  gate.log.push(id)
  if (id !== inUse) {
    while (!gate.open) await wait(40)
    await wait(60)
    gate.answered++
  }
  const at = (h) => new Date(Date.now() + h * H).toISOString()
  send(200, { five_hour: { utilization: 5 + i, resets_at: at(3) }, seven_day: { utilization: 20 + i, resets_at: at(99) }, limits: [{ kind: 'weekly_scoped', percent: 30 + i, resets_at: at(99), scope: { model: { display_name: 'Fable' } } }] })
}
const secureContext = tls.createSecureContext({ key: fs.readFileSync(path.join(root, 'k.pem')), cert: fs.readFileSync(path.join(root, 'c.pem')) })
const perHost = new Map()
const proxy = http.createServer((q, s) => { s.writeHead(503); s.end() })
proxy.on('connect', (q, sock, head) => {
  const host = q.url.split(':')[0]
  sock.on('error', () => {}); sock.write('HTTP/1.1 200 OK\r\n\r\n'); if (head.length) sock.unshift(head)
  const t = new tls.TLSSocket(sock, { isServer: true, secureContext, ALPNProtocols: ['http/1.1'] }); t.on('error', () => {})
  if (!perHost.has(host)) perHost.set(host, http.createServer((a, b) => { a.resume(); answer(host, a, b).catch(() => b.destroy()) }))
  perHost.get(host).emit('connection', t)
})
await new Promise((r) => proxy.listen(0, '127.0.0.1', r))
const proxyUrl = `http://127.0.0.1:${proxy.address().port}`

function seed(run, workspace) {
  const home = path.join(run, 'home'), data = path.join(run, 'data'), now = Date.now()
  const put = (file, body) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, typeof body === 'string' ? body : JSON.stringify(body), { mode: 0o600 }) }
  for (const d of ['tmp', 'ws', 'bin', 'xdg']) fs.mkdirSync(path.join(run, d), { recursive: true, mode: 0o700 })
  put(path.join(home, '.claude.json'), { hasCompletedOnboarding: true }); put(path.join(home, '.claude', 'settings.json'), {})
  const shared = path.join(home, '.claude', 'projects'); fs.mkdirSync(shared, { recursive: true })
  const accounts = ids.map((id, i) => {
    const dir = path.join(data, 'claude-profiles', id, 'home'), email = `${names[i]}@example.invalid`, org = `00000000-0000-4000-9000-0000000000${String(i + 10)}`
    put(path.join(dir, '.credentials.json'), { claudeAiOauth: { accessToken: `made-up-${id}`, refreshToken: `made-up-r-${id}`, expiresAt: now + 30 * 864e5, scopes: ['user:inference', 'user:profile', 'user:sessions:claude_code'], subscriptionType: 'pro', rateLimitTier: 'default_claude_max_5x' } })
    put(path.join(dir, '.claude.json'), { hasCompletedOnboarding: true, oauthAccount: { accountUuid: `00000000-0000-4000-8000-0000000000${String(i + 10)}`, emailAddress: email, organizationUuid: org, organizationName: 'Northwind', displayName: names[i] } })
    put(path.join(dir, 'settings.json'), {})
    fs.symlinkSync(shared, path.join(dir, 'projects'), 'junction')
    return { id, email, managedAuthPath: '', managedAuthRuntime: 'host', authMethod: 'subscription-oauth', organizationUuid: org, organizationName: 'Northwind', createdAt: now - 9e6 + i, updatedAt: now - 9e6 - i, lastAuthenticatedAt: now - 9e6 }
  })
  const claude = path.join(run, 'bin', win ? 'claude.cmd' : 'claude'), entry = path.join(import.meta.dirname, 'agent.mjs')
  fs.writeFileSync(claude, win ? `@echo off\r\nif "%~1"=="--version" (echo 2.1.326 (Claude Code)& exit /b 0)\r\n"${process.execPath}" "${entry}" %*\r\n` : `#!/bin/sh\ncase "$1" in --version|-v) echo '2.1.326 (Claude Code)'; exit 0;; esac\nexec '${process.execPath}' '${entry}' "$@"\n`, { mode: 0o755 })
  const slots = { host: inUse, wsl: {} }
  const settings = { workspaceDir: path.join(run, 'ws'), claudeOAuthUsageEnabled: true, automaticAccountSwitching: false, telemetry: { optedIn: false, installId: '00000000-0000-4000-8000-000000000000', existedBeforeTelemetryRelease: false }, uiLanguage: 'en', theme: 'dark', agentDefaultSurface: 'chat', nativeChatProviders: { claude: true }, agentCmdOverrides: { claude: `"${claude}"` }, sidebarSectionsIntro: 'dismissed', claudeManagedAccounts: accounts, activeClaudeManagedAccountId: inUse, activeClaudeManagedAccountIdsByRuntime: slots, providerAccountOrder: { claude: ids } }
  put(path.join(data, 'orca-data.json'), { settings, onboarding: { flowVersion: 4, closedAt: 1, outcome: 'completed', lastCompletedStep: 5 }, ui: { contextualToursAutoEligible: false, usagePercentageDisplayChangeNoticeDismissed: true, starNagCompleted: true, appRailIntroSeen: true } })
  return { home, data, bin: path.join(run, 'bin'), run, workspace }
}

async function launch(name) {
  ids = /^grow/.test(name) ? all.slice(0, 4) : all; inUse = /^grow/.test(name) ? 'c01' : /^hold/.test(name) ? 'c00' : 'c11'
  Object.assign(gate, { open: false, answered: 0, log: [] })
  const s = seed(path.join(root, name)), port = await new Promise((r) => { const p = net.createServer().listen(0, '127.0.0.1', () => { const n = p.address().port; p.close(() => r(n)) }) })
  const keep = Object.fromEntries(Object.entries(process.env).filter(([k]) => /^(SystemRoot|SystemDrive|windir|ComSpec|PATHEXT|ProgramFiles|ProgramFiles\(x86\)|ProgramData|NUMBER_OF_PROCESSORS|PROCESSOR_ARCHITECTURE|OS|DISPLAY|XAUTHORITY|DBUS_SESSION_BUS_ADDRESS|USER|USERNAME|LANG|SHELL)$/i.test(k)))
  const pathKey = Object.keys(process.env).find((k) => k.toUpperCase() === 'PATH')
  const env = { ...keep, [pathKey]: [s.bin, path.dirname(process.execPath), ...process.env[pathKey].split(path.delimiter).filter((d) => !/[\\/]\.(local|claude|cache)[\\/]/.test(d))].join(path.delimiter), HOME: s.home, USERPROFILE: s.home, APPDATA: path.join(s.home, 'AppData', 'Roaming'), LOCALAPPDATA: path.join(s.home, 'AppData', 'Local'), TMPDIR: path.join(s.run, 'tmp'), TEMP: path.join(s.run, 'tmp'), TMP: path.join(s.run, 'tmp'), XDG_CONFIG_HOME: path.join(s.home, '.config'), XDG_DATA_HOME: path.join(s.home, '.local', 'share'), XDG_CACHE_HOME: path.join(s.home, '.cache'), XDG_RUNTIME_DIR: path.join(s.run, 'xdg'), CHECK_REPO: repo, CHECK_WS: path.join(s.run, 'demo'), CHECK_LOG: path.join(root, 'agent.log'), ORCA_BACKGROUND_LAUNCH: '1', ORCA_DISABLE_MACOS_LOGIN_SHELL: '1', ORCA_E2E_HOME_DIR: s.home, ORCA_E2E_USER_DATA_DIR: s.data, ORCA_TELEMETRY_DISABLED: '1', DO_NOT_TRACK: '1', ELECTRON_DISABLE_SANDBOX: '1', HTTP_PROXY: proxyUrl, HTTPS_PROXY: proxyUrl, NO_PROXY: '127.0.0.1,localhost', NODE_TLS_REJECT_UNAUTHORIZED: '0' }
  const out = fs.openSync(path.join(root, `${name}.log`), 'a')
  const app = spawn(require('electron'), [repo, `--user-data-dir=${s.data}`, `--remote-debugging-port=${port}`, '--password-store=basic', '--use-mock-keychain', '--no-sandbox', '--disable-gpu', '--ignore-certificate-errors', `--proxy-server=${proxyUrl}`, '--proxy-bypass-list=127.0.0.1;localhost'], { cwd: repo, env, stdio: ['ignore', out, out] })
  const browser = await until(() => chromium.connectOverCDP(`http://127.0.0.1:${port}`, { timeout: 2000 }).catch(() => null), 60000)
  if (!browser) throw Error('the app did not start')
  const p = await until(() => browser.contexts()[0].pages().find((x) => !x.url().startsWith('devtools')), 30000)
  p.setDefaultTimeout(8000)
  const cdp = await p.context().newCDPSession(p)
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false }); await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true })
  // A hidden window draws few frames; a running screencast keeps it drawing.
  cdp.on('Page.screencastFrame', (f) => { cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {}) }); await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 20, everyNthFrame: 1 })
  await p.waitForSelector('[data-usage-trigger]', { timeout: 40000 })
  const clear = async () => { for (let i = 0; i < 6; i++) { const b = p.locator('button').filter({ hasText: /^(Got it|Skip|Not now|Dismiss|Keep Minimal|Use Chat UI|Set up later|Done)$/ }).first(); if (!(await b.isVisible().catch(() => false))) break; await b.click({ force: true }).catch(() => {}); await wait(250) } }
  await wait(1200); await clear()
  const from = Date.now()
  if (!(await until(() => gate.log.includes(inUse), 700))) { await p.locator('[data-usage-refresh]').first().click({ force: true }).catch(() => {}); await until(() => gate.log.includes(inUse), 20000) }
  log(name, 'first reading after ms', Date.now() - from, gate.log.length); await wait(600)
  const state = (x, y) => p.evaluate(([x, y, N]) => {
    const m = [...document.querySelectorAll('[role=menu]')].pop(), r = m?.querySelector('div[data-current=true]'); if (!r) return { rows: 0 }
    let s = r.parentElement; while (s && !/auto|scroll/.test(getComputedStyle(s).overflowY)) s = s.parentElement
    const c = s.getBoundingClientRect(), nm = (e) => e?.closest('[role=menuitem]')?.textContent.match(new RegExp(N))?.[0] ?? null
    const vis = (e) => { const q = e.getBoundingClientRect(); return Math.round((100 * Math.max(0, Math.min(q.bottom, c.bottom) - Math.max(q.top, c.top))) / q.height) }
    const f = document.activeElement?.closest('[role=menuitem]')
    return { top: Math.round(s.scrollTop), max: s.scrollHeight - s.clientHeight, current: vis(r), focus: f && s.contains(f) ? nm(f) : null, focusSeen: f && s.contains(f) ? vis(f) : null, under: x == null ? null : nm(document.elementFromPoint(x, y)), list: { x: c.x, y: c.y, w: c.width, h: c.height }, rows: [...s.querySelectorAll('[role=menuitem]')].filter(nm).length, waiting: s.querySelectorAll('[data-usage-bar]').length }
  }, [x, y, NAME])
  const active = () => p.evaluate(() => window.api.settings.get()).then((v) => { const id = v.activeClaudeManagedAccountIdsByRuntime?.host ?? v.activeClaudeManagedAccountId; return id ? names[ids.indexOf(id)] + '@' : id })
  const at = async (loc) => { const b = await loc.boundingBox(); return [b.x + Math.min(60, b.width / 2), b.y + b.height / 2] }
  const open = async () => {
    await p.mouse.click(...(await at(p.locator('[data-usage-trigger]').first()))); await p.waitForSelector('[role=menu]')
    const row = p.locator('[role=menu] [role=menuitem][aria-haspopup=menu]').filter({ hasText: 'Claude' }).first()
    for (let i = 0; i < 3 && (await p.locator('[role=menu]').count()) < 2; i++) { const [x, y] = await at(row); await p.mouse.move(x - 5, y - 3); await p.mouse.move(x, y, { steps: 3 }); await until(async () => (await p.locator('[role=menu]').count()) > 1, 2500) }
    if ((await state()).rows !== ids.length) await until(async () => (await state()).rows === ids.length, 6000)
    await wait(400)
  }
  const settle = async () => { let was = '', quiet = 0; await until(async () => { const s = await state(), k = `${gate.answered}/${s.max}`; quiet = k === was && gate.answered >= Math.min(6, ids.length - 1) ? quiet + 1 : 0; was = k; await wait(250); return quiet > 4 }, 12000); return state() }
  const shot = async (n) => { const r = await Promise.race([cdp.send('Page.captureScreenshot', { format: 'png' }).catch(() => null), wait(8000)]); if (r) fs.writeFileSync(path.join(root, 'shots', `${n}.png`), Buffer.from(r.data, 'base64')) }
  const frame = () => Promise.race([cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 1 }).catch(() => null), wait(1500)])
  const close = async () => { gate.open = true; await Promise.race([browser.newBrowserCDPSession().then((c) => c.send('Browser.close')).catch(() => {}), wait(5000)]); if (!(await until(() => app.exitCode !== null || app.signalCode !== null, 6000))) app.kill('SIGKILL'); await Promise.race([browser.close().catch(() => {}), wait(3000)]); await wait(300) }
  return { p, s, cdp, frame, state, active, at, open, settle, shot, close, clear }
}

let pass = 0, total = 0
const check = (name, ok, ...seen) => { total++; if (ok) pass++; log(ok ? 'PASS' : 'FAIL', name, '|', ...seen) }
const cases = {
  async 'resting'(a) {
    await a.open(); const before = await a.state(); gate.open = true; const z = await a.settle(); await a.shot('resting')
    check('14 accounts, number 12 in use, stays in view while numbers arrive', z.rows === 14 && z.current === 100 && z.max > before.max, { before, z })
    const row = (n) => a.p.locator('[role=menu]').last().locator('[role=menuitem]').filter({ hasText: n }), from = await a.at(row('jude.park')), to = await a.at(row('nora.blum')), was = await a.active()
    await a.p.mouse.move(...from); await a.p.mouse.down(); await a.p.mouse.move(...to, { steps: 5 }); await a.p.mouse.up(); await wait(500)
    check('press one account, let go on another: nothing chosen', (await a.active()) === was, { was, now: await a.active() })
    await a.p.mouse.click(...to); check('plain click chooses that account', Boolean(await until(async () => (await a.active()) === 'nora.blum@', 6000)), await a.active())
  },
  async 'keys-up'(a) { await keys(a, ['ArrowUp', 'ArrowUp'], 'zoe.marsh@') },
  async 'keys-up-more'(a) { await keys(a, ['ArrowUp', 'ArrowUp', 'ArrowUp', 'ArrowUp', 'ArrowUp', 'ArrowUp', 'ArrowUp'], null) },
  async 'keys-down'(a) { await keys(a, ['ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowDown'], null) },
  async 'pointer'(a) {
    await a.open(); const s = await a.state(); await a.p.mouse.move(s.list.x + 80, s.list.y + 60, { steps: 4 }); await wait(300); gate.open = true; const z = await a.settle(); await a.shot('pointer')
    check('pointer resting on a row while numbers arrive: the account in use stays in view', z.current === 100 && z.max > s.max, { top: z.top, current: z.current, focus: z.focus, focusVisible: await a.p.evaluate(() => document.activeElement?.matches(':focus-visible')) })
  },
  async 'wheel'(a) {
    await a.open(); const s = await a.state(); await a.p.mouse.move(s.list.x + 80, s.list.y + 120); await a.p.mouse.wheel(0, -90); await until(async () => { await a.frame(); return (await a.state()).top < s.top }, 6000); await wait(300); const b = await a.state(); gate.open = true; const z = await a.settle()
    check('wheel, then numbers arrive: the list does not jump back', b.top < s.top && z.current < 100, { start: s.top, afterWheel: b.top, end: z.top, current: z.current })
  },
  async 'arrows-wheel'(a) {
    await a.open(); const head = await a.p.locator('[role=menu]').last().boundingBox(); await a.p.mouse.click(head.x + 200, head.y + 12); await wait(150); for (const k of ['ArrowUp', 'ArrowUp']) { await a.p.keyboard.press(k); await wait(90) }
    const s = await a.state(); await a.p.mouse.move(s.list.x + 80, s.list.y + 120); await a.p.mouse.wheel(0, -160); await until(async () => { await a.frame(); return (await a.state()).top < s.top }, 6000); await wait(400); const b = await a.state(); gate.open = true; const z = await a.settle()
    check('arrow keys, then wheel, then numbers arrive: the list stays where the wheel left it', b.top < s.top && z.focus !== 'zoe.marsh@' && z.top < z.max - 40, { start: s.top, afterWheel: b.top, end: z.top, max: z.max, focus: z.focus })
  },
  async 'scrollbar'(a) {
    await a.open(); const s = await a.state(), x = s.list.x + s.list.w - 4, y = s.list.y + (s.list.h * (s.top + s.list.h / 2)) / (s.max + s.list.h)
    await a.p.mouse.move(x, y); await a.p.mouse.down(); await a.p.mouse.move(x, y - 90, { steps: 6 }); await a.p.mouse.up(); await until(async () => { await a.frame(); return (await a.state()).top < s.top }, 6000); await wait(300); const b = await a.state(); gate.open = true; const z = await a.settle()
    check('scrollbar drag, then numbers arrive: the list does not jump back', b.top < s.top && z.current < 100, { start: s.top, afterDrag: b.top, end: z.top, current: z.current })
  },
  ...Object.fromEntries([0.55, 0.7, 0.85].map((f) => [`hold-${f}`, async (a) => {
    await a.open(); const s = await a.state(), x = s.list.x + 80, y = s.list.y + s.list.h * f, was = await a.active()
    await a.p.mouse.move(x, y); const pressed = (await a.state(x, y)).under; await a.p.mouse.down(); gate.open = true
    const moved = await until(async () => { const u = (await a.state(x, y)).under; return u && u !== pressed ? u : null }, 9000); await a.p.mouse.up(); await wait(900); const now = await a.active()
    check(`press held while rows move (height ${f}): no other account chosen`, Boolean(moved) && (now === was || now === pressed), { pressed, under: moved, was, now })
  }])),
  ...Object.fromEntries(['Used', 'header'].flatMap((where) => ['mouse', 'touch'].map((kind) => [`grow-${where}-${kind}`, async (a) => {
    await a.open(); const m = a.p.locator('[role=menu]').last(), box = await m.boundingBox(), was = await a.active()
    let [x, y] = [box.x + 60, box.y + 14]; if (where === 'Used') [x, y] = await a.at(m.getByText('Used', { exact: true }).last())
    const touch = (type, touchPoints) => a.cdp.send('Input.dispatchTouchEvent', { type, touchPoints })
    if (kind === 'mouse') { await a.p.mouse.move(x, y); await a.p.mouse.down() } else await touch('touchStart', [{ x, y }])
    gate.open = true; const over = await until(async () => (await a.state(x, y)).under, 9000)
    if (kind === 'mouse') await a.p.mouse.up(); else await touch('touchEnd', [])
    await wait(900); const now = await a.active(); check(`menu grows during a ${kind} press on ${where}: no account chosen`, Boolean(over) && now === was, { over, was, now })
  }]))),
  async 'hold-touch'(a) {
    await a.open(); const s = await a.state(), x = s.list.x + 80, y = s.list.y + s.list.h * 0.55, was = await a.active(), pressed = (await a.state(x, y)).under
    await a.cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] }); gate.open = true
    const over = await until(async () => { const u = (await a.state(x, y)).under; return u && u !== pressed ? u : null }, 9000); await a.cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await wait(900); const now = await a.active()
    check('finger held while rows move: no other account chosen', Boolean(over) && now === was, { pressed, over, was, now })
  },
  async 'script-scroll'(a) {
    await a.open(); const s = await a.state(); await a.p.evaluate(() => { let e = [...document.querySelectorAll('[role=menu]')].pop().querySelector('div[data-current=true]'); while (!/auto|scroll/.test(getComputedStyle(e).overflowY)) e = e.parentElement; e.scrollTop = 0 }); await wait(300); gate.open = true; const z = await a.settle()
    check('list scrolled by another tool, then numbers arrive: it stays there', s.top > 0 && z.top === 0, { start: s.top, end: z.top })
  },
  async 'right-click'(a) {
    await a.open(); gate.open = true; await a.settle(); const row = (n) => a.p.locator('[role=menu]').last().locator('[role=menuitem]').filter({ hasText: n }), was = await a.active()
    await row('jude.park').scrollIntoViewIfNeeded(); await a.p.mouse.click(...(await a.at(row('jude.park'))), { button: 'right' }); await wait(400); const between = await a.active(); await row('ivy.chen').evaluate((e) => e.click())
    const now = await until(async () => ((await a.active()) === 'ivy.chen@' ? 'ivy.chen@' : null), 6000); check('right click on one account, then a script click on another: the second is chosen', between === was && now === 'ivy.chen@', { was, afterRightClick: between, now: await a.active() })
  },
  async 'chat'(a) {
    gate.open = true
    const demo = path.join(a.s.run, 'demo'); fs.mkdirSync(demo, { recursive: true }); fs.writeFileSync(path.join(demo, 'README.md'), '# Demo\n')
    const git = (...x) => execFileSync('git', ['-c', 'user.name=Check', '-c', 'user.email=check@example.invalid', ...x], { cwd: demo, stdio: 'ignore' }); git('init', '-q', '-b', 'main'); git('add', '.'); git('commit', '-qm', 'Demo')
    await chat(a, demo)
  }
}
async function keys(a, list, last) {
  await a.open(); const head = await a.p.locator('[role=menu]').last().boundingBox(); await a.p.mouse.move(head.x + 200, head.y + 12, { steps: 4 }); await a.p.mouse.click(head.x + 200, head.y + 12); await wait(150); const walk = []; for (const k of list) { await a.p.keyboard.press(k); await wait(90); walk.push(await a.p.evaluate(() => document.activeElement?.textContent.slice(0, 12) || document.activeElement?.getAttribute('aria-label'))) }
  const b = await a.state(); gate.open = true; const z = await a.settle(); await a.shot(list[0] + list.length); await a.p.keyboard.press('Enter'); const now = await until(async () => (await a.active()) === z.focus, 6000)
  check(`opened by mouse, ${list[0]} x${list.length}: the chosen row stays in view and Enter takes it`, z.focus !== null && z.focus === b.focus && (!last || z.focus === last) && z.focusSeen === 100 && now, { focus: z.focus, seenBefore: b.focusSeen, seenAfter: z.focusSeen, chosen: await a.active(), walk })
}
async function chat(a, demo) {
  const { p } = a
  const { openChat } = await import('./chat.mjs'); await openChat({ p, demo, wait, until, clear: a.clear, log, shot: a.shot })
  const sw = p.locator('button[aria-label="Switch account"]').last(); await sw.waitFor({ state: 'visible', timeout: 15000 }); await until(async () => (await sw.getAttribute('aria-disabled')) !== 'true', 15000)
  await p.mouse.click(...(await a.at(sw))); await until(async () => (await a.state()).rows === 14, 8000); await wait(1200); const s = await a.state(); await a.shot('chat')
  const menu = p.locator('[role=menu]').last(), seen = await menu.locator('[role=menuitem]').evaluateAll((els) => { let s = els[0].parentElement; while (s && !/auto|scroll/.test(getComputedStyle(s).overflowY)) s = s.parentElement; const c = s.getBoundingClientRect(); return els.filter((e) => { const r = e.getBoundingClientRect(); return r.top >= c.top && r.bottom <= c.bottom && e.getAttribute('data-current') !== 'true' }).map((e) => e.textContent.match(/[a-z]+\.[a-z]+@/)?.[0]).filter(Boolean) })
  const row = (n) => menu.locator('[role=menuitem]').filter({ hasText: n }), from = await a.at(row(seen[1])), to = await a.at(row(seen[2])), was = await a.active()
  await p.mouse.move(...from); await p.mouse.down(); await p.mouse.move(...to, { steps: 5 }); await p.mouse.up(); await wait(600)
  check('chat list, 14 accounts: press one, let go on another: nothing chosen', s.rows === 14 && (await a.active()) === was, { rows: s.rows, was, now: await a.active() })
  await p.mouse.click(...to); check('chat list: plain click chooses that account', Boolean(await until(async () => (await a.active()) === seen[2], 8000)), { clicked: seen[2], now: await a.active() })
}

for (const [name, run] of Object.entries(cases)) {
  if (!new RegExp(only).test(name)) continue
  let a; const t = [Date.now()]
  try { a = await launch(name); t.push(Date.now()); await run(a) } catch (e) { check(`${name} ran`, false, String(e.stack ?? e).slice(0, 300), gate.log); await a?.shot(`error-${name}`).catch(() => {}) }
  t.push(Date.now()); await a?.close(); t.push(Date.now()); log('  ms start, case, close', t.slice(1).map((v, i) => v - t[i]))
}
log('blocked hosts', [...other]); log(`${process.platform} pass=${pass}/${total}`)
fs.writeFileSync(path.join(root, 'result.txt'), `${lines.join('\n')}\n`)
process.exit(0)
