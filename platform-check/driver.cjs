const fs = require('node:fs')
const net = require('node:net')
const os = require('node:os')
const path = require('node:path')
const { createHash, randomUUID } = require('node:crypto')
const { execFileSync, spawnSync } = require('node:child_process')
const { _electron: electron } = require(path.join(process.cwd(), 'node_modules/playwright-core'))

const build = process.argv[2]
if (process.platform !== 'win32' || process.arch !== 'x64' || process.env.GITHUB_ACTIONS !== 'true' || process.env.FIXTURE_RUNNER_ENVIRONMENT !== 'github-hosted') {
  throw Error('unsupported-runner')
}

const hosted = process.env.RUNNER_TEMP
const out = process.env.OUT_DIR
const runnerHome = fs.realpathSync(os.homedir())
const root = path.join(fs.realpathSync(hosted), 'win-case5-diag-' + build)
const bin = path.join(root, 'bin')
const fakeClaude = path.join(bin, 'claude.exe')
const STUB_AGENTS = ['codex', 'agy', 'gemini', 'grok', 'opencode', 'pi', 'cursor-agent']
const ACCOUNTS = [
  { id: 'acct-z', tag: 'Z', email: 'z@example.invalid', org: 'org-z' },
  { id: 'acct-a', tag: 'A', email: 'a@example.invalid', org: 'org-a' },
  { id: 'acct-b', tag: 'B', email: 'b@example.invalid', org: 'org-b' },
  { id: 'acct-c', tag: 'C', email: 'c@example.invalid', org: 'org-c' }
]

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const safeError = (code) => Object.assign(new Error(code), { receiptCode: code })
function assert(ok, code) { if (!ok) throw safeError(code) }

const log = (stage, detail) => {
  fs.appendFileSync(path.join(out, build + '.jsonl'), JSON.stringify({ stage, detail }) + '\n')
  console.log(build, stage)
}

function makeEnv(modeRoot, dataDir, planTraceFile) {
  const modeHome = path.join(modeRoot, 'home')
  const tmpDir = path.join(modeRoot, 'tmp')
  const appData = path.join(modeHome, 'Roaming')
  const localAppData = path.join(modeHome, 'Local')
  for (const d of [modeHome, tmpDir, appData, localAppData, path.join(modeRoot, 'config'), path.join(modeRoot, 'cache'), path.join(modeRoot, 'state'), path.join(modeRoot, 'codex')]) {
    fs.mkdirSync(d, { recursive: true })
  }
  const env = {}
  for (const [k, v] of Object.entries(process.env)) {
    if (v === undefined) continue
    if (/^(ELECTRON_RUN_AS_NODE|ORCA_|AGY_|ANTHROPIC_|OPENAI_|GOOGLE_|GEMINI_|CODEX_|CLAUDE_|GH_TOKEN$|GITHUB_TOKEN$|PATH$|PSMODULEPATH$)/i.test(k)) continue
    env[k] = v
  }
  Object.assign(env, {
    HOME: modeHome,
    USERPROFILE: modeHome,
    HOMEDRIVE: modeHome.slice(0, 2),
    HOMEPATH: modeHome.slice(2),
    APPDATA: appData,
    LOCALAPPDATA: localAppData,
    TEMP: tmpDir,
    TMP: tmpDir,
    XDG_CONFIG_HOME: path.join(modeRoot, 'config'),
    XDG_CACHE_HOME: path.join(modeRoot, 'cache'),
    XDG_DATA_HOME: path.join(modeRoot, 'xdg-data'),
    XDG_STATE_HOME: path.join(modeRoot, 'state'),
    CODEX_HOME: path.join(modeRoot, 'codex'),
    PATH: [
      bin,
      path.dirname(process.execPath),
      'C:\\Windows\\System32',
      'C:\\Windows',
      'C:\\Windows\\System32\\WindowsPowerShell\\v1.0',
      'C:\\Program Files\\Git\\cmd',
      'C:\\Program Files\\Git\\mingw64\\bin'
    ].join(';'),
    HTTPS_PROXY: 'http://127.0.0.1:9519',
    HTTP_PROXY: 'http://127.0.0.1:9519',
    NO_PROXY: 'localhost,127.0.0.1',
    GIT_CONFIG_GLOBAL: 'NUL',
    GIT_CONFIG_NOSYSTEM: '1',
    ORCA_BACKGROUND_LAUNCH: '1',
    ORCA_E2E_HOME_DIR: modeHome,
    ORCA_E2E_USER_DATA_DIR: dataDir,
    ORCA_E2E_HEADLESS: '1',
    ORCA_TELEMETRY_DISABLED: '1',
    ORCA_PLAN_TRACE_FILE: planTraceFile,
    FIXTURE_ROOT: modeRoot,
    FIXTURE_NODE: process.execPath,
    FIXTURE_HOOK_FIRE: path.join(__dirname, 'hook-fire.mjs'),
    NODE_ENV: 'development'
  })
  return env
}

function buildStandins(defaultModeRoot) {
  fs.mkdirSync(bin, { recursive: true })
  const helperPath = path.join(__dirname, 'hook-fire.mjs')
  const csc = 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe'
  const claudeCs = fs.readFileSync(path.join(__dirname, 'claude.cs'), 'utf8')
    .replace('Environment.GetEnvironmentVariable("FIXTURE_NODE")', `(Environment.GetEnvironmentVariable("FIXTURE_NODE") ?? ${JSON.stringify(process.execPath)})`)
    .replace('Environment.GetEnvironmentVariable("FIXTURE_HOOK_FIRE")', `(Environment.GetEnvironmentVariable("FIXTURE_HOOK_FIRE") ?? ${JSON.stringify(helperPath)})`)
    .replaceAll('sid, resumed, ""', `sid, resumed, ${JSON.stringify(defaultModeRoot)}`)
    .replace('(resumed ? "1" : "0");', `(resumed ? "1" : "0") + " " + Quote(${JSON.stringify(defaultModeRoot)});`)
  const claudeCsPath = path.join(root, 'claude-gen.cs')
  fs.writeFileSync(claudeCsPath, claudeCs)
  execFileSync(csc, ['-nologo', '-optimize+', '-out:' + fakeClaude, claudeCsPath], { stdio: 'ignore', timeout: 30000 })

  const stubExe = path.join(__dirname, 'stub.exe')
  for (const name of STUB_AGENTS) {
    fs.copyFileSync(stubExe, path.join(bin, name + '.exe'))
  }
}

function initGitRepo(dir) {
  fs.mkdirSync(dir, { recursive: true })
  execFileSync('git', ['init', '-q', dir], { stdio: 'ignore', timeout: 10000 })
  execFileSync('git', ['-C', dir, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--allow-empty', '-qm', 'Initialize fixture'], {
    stdio: 'ignore',
    timeout: 10000
  })
}

function seedClaudeProfile(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true })
  const managed = []
  for (const a of ACCOUNTS) {
    const profileDir = path.join(dataDir, 'claude-profiles', a.id)
    const homeDir = path.join(profileDir, 'home')
    fs.mkdirSync(homeDir, { recursive: true })
    fs.writeFileSync(path.join(profileDir, 'profile.json'), JSON.stringify({ version: 1, accountId: a.id, runtime: 'host' }))
    fs.writeFileSync(
      path.join(homeDir, '.claude.json'),
      JSON.stringify({
        oauthAccount: {
          accountUuid: 'uuid-' + a.tag,
          emailAddress: a.email,
          organizationUuid: a.org,
          organizationName: 'Org ' + a.tag
        }
      })
    )
    fs.writeFileSync(
      path.join(homeDir, '.credentials.json'),
      JSON.stringify({
        claudeAiOauth: {
          accessToken: 'fixture-token-' + a.tag,
          refreshToken: 'fixture-refresh-' + a.tag,
          expiresAt: 4102444800000
        }
      })
    )
    managed.push({
      id: a.id,
      email: a.email,
      organizationUuid: a.org,
      organizationName: 'Org ' + a.tag,
      managedAuthPath: homeDir,
      addedAt: 1700000000000 + managed.length
    })
  }
  fs.writeFileSync(
    path.join(dataDir, 'orca-data.json'),
    JSON.stringify({
      settings: {
        claudeManagedAccounts: managed,
        activeClaudeManagedAccountId: 'acct-z',
        activeClaudeManagedAccountIdsByRuntime: { host: 'acct-z', wsl: {} },
        claudeAccountSwitchRunningSessions: 'restart',
        agentStatusHooksEnabled: true,
        agentCliUpdateMode: 'off',
        checkAgentCliUpdates: false,
        agentCmdOverrides: { claude: fakeClaude },
        telemetry: { optedIn: false, installId: '00000000-0000-4000-8000-000000000000', existedBeforeTelemetryRelease: false }
      },
      onboarding: { flowVersion: 4, closedAt: 1, outcome: 'completed', lastCompletedStep: 5 },
      ui: { usagePercentageDisplayChangeNoticeDismissed: true, sidebarSectionsIntro: 'dismissed', unifiedSidebarIntro: 'dismissed' }
    })
  )
}

function readJsonl(file) {
  if (!fs.existsSync(file)) return []
  return fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map((l) => {
    try { return JSON.parse(l) } catch { return { raw: l } }
  })
}

async function until(check, ms = 30000, stepMs = 50) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    const val = await check()
    if (val) return val
    await wait(stepMs)
  }
  return null
}

function localRpc(dataDir, method, params = {}, timeoutMs = 45000) {
  const metaPath = path.join(dataDir, 'orca-runtime.json')
  const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'))
  const transports = Array.isArray(meta.transports) ? meta.transports : (meta.transport ? [meta.transport] : [])
  const transport = transports.find((t) => t.kind === 'unix' || t.kind === 'named-pipe')
  assert(transport?.endpoint && meta.authToken, 'missing-runtime-metadata')
  return new Promise((resolve, reject) => {
    const id = randomUUID()
    let buf = ''
    let done = false
    const sock = net.createConnection(transport.endpoint)
    const timer = setTimeout(() => {
      if (done) return
      done = true
      sock.destroy()
      reject(safeError('rpc-timeout-' + method))
    }, timeoutMs)
    sock.on('connect', () => {
      sock.write(JSON.stringify({ id, method, params, authToken: meta.authToken }) + '\n')
    })
    sock.on('data', (chunk) => {
      buf += chunk.toString('utf8')
      let idx
      while ((idx = buf.indexOf('\n')) !== -1) {
        const line = buf.slice(0, idx).trim()
        buf = buf.slice(idx + 1)
        if (!line) continue
        let msg
        try { msg = JSON.parse(line) } catch { continue }
        if (msg._keepalive) { timer.refresh(); continue }
        if (msg.id !== id) continue
        done = true
        clearTimeout(timer)
        sock.end()
        if (msg.ok) resolve(msg.result)
        else reject(safeError(method + ':' + String(msg.error?.code ?? 'error') + ':' + String(msg.error?.message ?? '').slice(0, 80)))
        return
      }
    })
    sock.on('error', (err) => {
      if (done) return
      done = true
      clearTimeout(timer)
      reject(safeError('rpc-sock-' + (err.code || err.message)))
    })
  })
}

async function stopElectron(app) {
  const child = app.process()
  const pid = child?.pid
  const exited = new Promise((resolve) => {
    if (!child || child.exitCode !== null || child.signalCode !== null) return resolve(true)
    child.once('exit', () => resolve(true))
  })
  let closed = false
  try {
    await Promise.race([app.close().then(() => { closed = true }), wait(10000)])
  } catch {}
  await Promise.race([exited, wait(3000)])
  let forced = false
  if (pid && child && child.exitCode === null && child.signalCode === null) {
    forced = true
    try { spawnSync('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', timeout: 5000 }) } catch {}
    await Promise.race([exited, wait(3000)])
  }
  return { graceful: !forced && (child?.exitCode === 0 || closed), forced, exitCode: child?.exitCode ?? null }
}

function electronBaseArgs(dataDir) {
  return [
    '--user-data-dir=' + dataDir,
    '--proxy-server=http://127.0.0.1:9519',
    '--disable-background-networking',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost',
    process.cwd()
  ]
}

function verifyLiveTerminalHost() {
  const hostPath = path.join(process.cwd(), 'native/orca-terminal-host/.build/win32-x64/orca-terminal-host.exe')
  const sha = createHash('sha256').update(fs.readFileSync(hostPath)).digest('hex')
  const r = spawnSync(
    'powershell.exe',
    ['-NoProfile', '-Command', "Get-CimInstance Win32_Process -Filter \"Name='orca-terminal-host.exe'\" | Select-Object ProcessId,ExecutablePath | ConvertTo-Json -Compress"],
    { encoding: 'utf8', timeout: 10000 }
  )
  const live = (r.stdout || '').trim()
  assert(live.includes('orca-terminal-host.exe'), 'missing-live-terminal-host-win')
  return { sha, live }
}

async function runDiagSuite({ mode, modeRoot, worktree, rpc, selectClaude, planTraceFile }) {
  const claudeLog = path.join(modeRoot, 'claude-events.jsonl')
  const readClaude = () => readJsonl(claudeLog)
  const readTrace = () => readJsonl(planTraceFile)

  async function closeAll() {
    const listed = await rpc('terminal.list', { worktree }).catch(() => ({ terminals: [] }))
    for (const t of listed.terminals || []) {
      if (t.handle) await rpc('terminal.close', { terminal: t.handle }).catch(() => {})
    }
    await wait(900)
  }

  async function setupOnB() {
    await closeAll()
    await selectClaude('acct-z', { runningSessions: 'keep' })
    const startIdx = readClaude().length
    await Promise.all(
      Array.from({ length: 4 }, () =>
        rpc('agent.launch', {
          agent: 'claude',
          surface: 'terminal',
          target: { kind: 'existing', worktree },
          presentation: 'background'
        })
      )
    )
    const readyZ = await until(() => {
      const evs = readClaude().slice(startIdx).filter((e) => e.event === 'ready' && !e.resumed)
      return evs.length >= 4 ? evs : null
    }, 35000, 100)
    assert(readyZ && readyZ.length === 4, mode + '-spawn-z-timeout')
    await wait(1200)
    const sids = readyZ.map((e) => e.sid)

    const traceIdxAskB = readTrace().length
    const askB = await selectClaude('acct-b', { runningSessions: 'ask' })
    const askBId = askB?.runningSessions?.askId
    assert(askBId && askB.runningSessions.canRestart === 4, mode + '-askB-failed')

    const idxAnsB = readClaude().length
    const ansB = await selectClaude('acct-b', { runningSessions: 'restart', answersAsk: true, answersAskId: askBId })
    const readyB = await until(() => {
      const evs = readClaude().slice(idxAnsB).filter((e) => e.event === 'ready' && e.resumed && e.account === 'B' && sids.includes(e.sid))
      return new Set(evs.map((e) => e.sid)).size === 4 ? evs : null
    }, 45000, 100)
    assert(readyB, mode + '-resume-b-timeout')

    return {
      sids,
      readyZHooks: readyZ.map((e) => ({ sid: e.sid, account: e.account, paneKey: e.paneKey, hasProfileSettings: e.hasProfileSettings, hasDefaultSettings: e.hasDefaultSettings, hooks: e.hooks })),
      readyBHooks: readyB.map((e) => ({ sid: e.sid, account: e.account, paneKey: e.paneKey, hasProfileSettings: e.hasProfileSettings, hasDefaultSettings: e.hasDefaultSettings, hooks: e.hooks })),
      askB: askB.runningSessions,
      ansB: ansB?.runningSessions ?? null,
      tracesDuringSetup: readTrace().slice(traceIdxAskB)
    }
  }

  async function runVariant(variantName, beforeAskC) {
    const setup = await setupOnB()
    const extra = await beforeAskC(setup)
    const traceIdxAskC = readTrace().length
    const askC = await selectClaude('acct-c', { runningSessions: 'ask' })
    await wait(300)
    const askCTraces = readTrace().slice(traceIdxAskC)
    const detail = {
      askCReply: askC?.runningSessions ?? null,
      activeAfterAskC: askC?.activeAccountId ?? null,
      askB: setup.askB,
      ansB: setup.ansB,
      readyZHooks: setup.readyZHooks,
      readyBHooks: setup.readyBHooks,
      restartDoneTraces: setup.tracesDuringSetup.filter((t) => t.kind === 'restart-ok'),
      askBPlanTrace: setup.tracesDuringSetup.find((t) => t.kind === 'planMove' && t.toAccountId === 'acct-b') ?? null,
      askCPlanTraces: askCTraces.filter((t) => t.kind === 'planMove'),
      extra
    }
    log(mode + ':' + variantName, {
      askCReply: detail.askCReply,
      askCPanes: (detail.askCPlanTraces[0]?.panesEvaluated || []).map((p) => ({
        ptyId: p.ptyId,
        fg: p.foregroundName,
        readFg: p.readForeground,
        folder: p.folder,
        folderSource: p.folderSource,
        onOutgoing: p.onOutgoing,
        reason: p.reason
      }))
    })
    return detail
  }

  const outResults = {}
  // 1) Immediately after all 4 reach ready on B
  outResults.askC_immediate = await runVariant('askC-immediate', async () => ({ waitedMs: 0 }))

  // 2) 15 seconds after all 4 reach ready on B
  outResults.askC_after_15s = await runVariant('askC-after-15s', async () => {
    await wait(15000)
    return { waitedMs: 15000 }
  })

  // 3) After sending a prompt in each of the 4 terminals on B
  outResults.askC_after_prompt = await runVariant('askC-after-prompt', async (setup) => {
    await wait(1000)
    const listed = await rpc('terminal.list', { worktree })
    const handles = (listed.terminals || []).map((t) => t.handle).filter(Boolean)
    const promptIdx = readClaude().length
    const sendReplies = []
    for (const handle of handles) {
      const r = await rpc('terminal.send', { terminal: handle, text: 'hello', enter: true }).catch((e) => ({ error: e.message }))
      sendReplies.push({ handle, ok: !r?.error, accepted: r?.send?.accepted ?? null, refused: r?.send?.refusedReason ?? null, error: r?.error ?? null })
    }
    const promptEvs = await until(() => {
      const evs = readClaude().slice(promptIdx).filter((e) => e.event === 'prompt' && setup.sids.includes(e.sid))
      return new Set(evs.map((e) => e.sid)).size === 4 ? evs : null
    }, 20000, 100)
    await wait(1500)
    return {
      handleCount: handles.length,
      sendReplies,
      promptCount: promptEvs ? promptEvs.length : 0,
      promptHooks: (promptEvs || []).map((e) => ({ sid: e.sid, account: e.account, hooks: e.hooks }))
    }
  })

  await closeAll()
  return outResults
}

function snapshotConfigs() {
  const configs = {}
  for (const f of ['.codex/config.toml', '.claude/settings.json', '.gemini/settings.json', '.gemini/antigravity-cli/settings.json']) {
    const file = path.join(runnerHome, f)
    configs[f] = fs.existsSync(file) ? createHash('sha256').update(fs.readFileSync(file)).digest('hex') : null
  }
  return configs
}

async function runHeadlessMode() {
  const modeRoot = path.join(root, 'headless')
  const dataDir = path.join(modeRoot, 'data')
  const project = path.join(modeRoot, 'project')
  const planTraceFile = path.join(out, build + '-headless-plan-trace.jsonl')
  fs.mkdirSync(modeRoot, { recursive: true })
  initGitRepo(project)
  seedClaudeProfile(dataDir)
  buildStandins(modeRoot)

  const env = makeEnv(modeRoot, dataDir, planTraceFile)
  const app = await electron.launch({
    args: [...electronBaseArgs(dataDir), '--serve', '--serve-json', '--serve-port', '0', '--serve-no-pairing'],
    env,
    timeout: 60000
  })
  try {
    const ready = await until(() => {
      const p = path.join(dataDir, 'orca-runtime.json')
      if (!fs.existsSync(p)) return null
      try { const m = JSON.parse(fs.readFileSync(p, 'utf8')); return m.authToken ? m : null } catch { return null }
    }, 45000, 150)
    assert(ready, 'headless-runtime-metadata-timeout')
    await wait(1200)

    const rpc = (method, params) => localRpc(dataDir, method, params)
    await rpc('repo.add', { path: project, kind: 'git', displayName: 'HeadlessSample' })
    const wtList = await rpc('worktree.list', {})
    const norm = (p) => String(p || '').replaceAll('\\', '/').toLowerCase()
    const wt = (wtList.worktrees || []).find((x) => norm(x.path) === norm(project) || norm(x.git?.path) === norm(project) || x.displayName === 'HeadlessSample')?.id
    assert(wt, 'headless-missing-worktree')

    const t0 = await rpc('terminal.create', { worktree: wt })
    await wait(1200)
    log('headless:host', verifyLiveTerminalHost())
    if (t0?.handle) await rpc('terminal.close', { terminal: t0.handle }).catch(() => {})

    const selectClaude = (accountId, opts = {}) => rpc('accounts.selectClaude', { accountId, ...opts })
    return await runDiagSuite({ mode: 'headless', modeRoot, worktree: wt, rpc, selectClaude, planTraceFile })
  } finally {
    log('headless:stop', await stopElectron(app))
  }
}

async function runDesktopBgMode() {
  const modeRoot = path.join(root, 'desktop')
  const dataDir = path.join(modeRoot, 'data')
  const projectFg = path.join(modeRoot, 'project-fg')
  const projectBg = path.join(modeRoot, 'project-bg')
  const planTraceFile = path.join(out, build + '-desktop-plan-trace.jsonl')
  fs.mkdirSync(modeRoot, { recursive: true })
  initGitRepo(projectFg)
  initGitRepo(projectBg)
  seedClaudeProfile(dataDir)
  buildStandins(modeRoot)

  const env = makeEnv(modeRoot, dataDir, planTraceFile)
  const app = await electron.launch({
    args: electronBaseArgs(dataDir),
    env,
    timeout: 60000
  })
  try {
    const page = await app.firstWindow({ timeout: 45000 })
    page.setDefaultTimeout(10000)
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.waitForFunction(() => Boolean(window.api?.runtime?.call && window.api?.claudeAccounts?.moveUnheldRunningSessions), null, { timeout: 25000 })
    const later = page.getByText('Set up later', { exact: true }).first()
    if (await later.isVisible().catch(() => false)) await later.click().catch(() => {})
    await wait(1500)

    const rpc = async (method, params) => {
      const ans = await page.evaluate((req) => window.api.runtime.call(req), { method, params })
      if (!ans || !ans.ok) throw safeError(method + ':' + String(ans?.error?.code ?? 'rejected') + ':' + String(ans?.error?.message ?? '').slice(0, 80))
      return ans.result
    }

    await rpc('repo.add', { path: projectFg, kind: 'git', displayName: 'FgWorkspace' })
    await rpc('repo.add', { path: projectBg, kind: 'git', displayName: 'BgWorkspace' })
    const wtList = await rpc('worktree.list', {})
    const norm = (p) => String(p || '').replaceAll('\\', '/').toLowerCase()
    const wtFg = (wtList.worktrees || []).find((x) => norm(x.path) === norm(projectFg) || x.displayName === 'FgWorkspace')?.id
    const wtBg = (wtList.worktrees || []).find((x) => norm(x.path) === norm(projectBg) || x.displayName === 'BgWorkspace')?.id
    assert(wtFg && wtBg, 'desktop-missing-worktrees')

    await rpc('terminal.create', { worktree: wtFg })
    await wait(1200)
    const fgTerms = await rpc('terminal.list', { worktree: wtFg }).catch(() => ({ terminals: [] }))
    const fgPtyIds = (fgTerms.terminals || []).map((t) => t.ptyId).filter(Boolean)
    log('desktop:host', verifyLiveTerminalHost())

    const selectClaude = async (accountId, opts = {}) => {
      return await page.evaluate(
        async ({ accountId, opts, fgPtyIds }) => {
          const before = await window.api.claudeAccounts.list()
          const target = { runtime: 'host' }
          const after = opts.answersAsk ? before : await window.api.claudeAccounts.select({ accountId })
          const change = {
            target,
            before: { state: before, accountId: before.activeAccountId },
            after: { state: after, accountId: after.activeAccountId },
            ...(opts.runningSessions ? { runningSessions: opts.runningSessions } : {}),
            ...(opts.answersAsk ? { answersAskFor: accountId } : {}),
            ...(opts.answersAsk && opts.answersAskId ? { answersAskId: opts.answersAskId } : {})
          }
          const runningSessions = await window.api.claudeAccounts.moveUnheldRunningSessions({
            change,
            heldPtyIds: fgPtyIds
          })
          return { ...after, ...(runningSessions ? { runningSessions } : {}) }
        },
        { accountId, opts, fgPtyIds }
      )
    }

    return await runDiagSuite({ mode: 'desktop-bg', modeRoot, worktree: wtBg, rpc, selectClaude, planTraceFile })
  } finally {
    log('desktop:stop', await stopElectron(app))
  }
}

async function main() {
  log('begin', { platform: process.platform, arch: process.arch, build })
  const beforeConfigs = snapshotConfigs()
  log('before', { configs: beforeConfigs })
  fs.mkdirSync(root, { recursive: true })
  const summary = { platform: process.platform, arch: process.arch, build, headless: {}, desktopBg: {} }
  try {
    summary.headless = await runHeadlessMode()
    summary.desktopBg = await runDesktopBgMode()
  } finally {
    const afterConfigs = snapshotConfigs()
    log('after', { configs: afterConfigs, unchanged: JSON.stringify(beforeConfigs) === JSON.stringify(afterConfigs) })
    fs.writeFileSync(path.join(out, build + '-summary.json'), JSON.stringify(summary, null, 2) + '\n')
  }
}

setTimeout(() => {
  log('timeout', true)
  process.exit(2)
}, 900000).unref()

main()
  .catch((e) => {
    log('blocked', { code: e.receiptCode ?? e.name, message: String(e.message || '').slice(0, 180), line: e.stack?.split('\n')[1]?.match(/:[0-9]+:[0-9]+/)?.[0] })
    process.exitCode = 1
  })
  .finally(() => process.exit(process.exitCode ?? 0))
