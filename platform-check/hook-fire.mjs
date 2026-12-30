import { spawnSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const [phase, pidStr, sid, resumedStr, rootArg] = process.argv.slice(2)
const pid = Number(pidStr || process.pid)
const resumed = resumedStr === '1'
const home = process.env.HOME || process.env.USERPROFILE || ''
const configDir = process.env.CLAUDE_CONFIG_DIR || join(home, '.claude')
const root = process.env.FIXTURE_ROOT || rootArg || configDir
const logPath = join(root, 'claude-events.jsonl')
const paneKey = process.env.ORCA_PANE_KEY || process.env.ORCA_AGENT_PANE || null
const cwd = process.cwd()

function accountFromDir(dir) {
  const m = String(dir || '').replaceAll('\\', '/').match(/\/claude-profiles\/acct-([a-z0-9_-]+)\/home/i)
  if (m) return m[1].toUpperCase()
  return 'DEFAULT'
}

function appendEvent(extra = {}) {
  try {
    mkdirSync(dirname(logPath), { recursive: true })
    appendFileSync(
      logPath,
      JSON.stringify({
        ts: new Date().toISOString(),
        ms: Date.now(),
        event: phase,
        pid,
        sid,
        resumed,
        account: accountFromDir(configDir),
        paneKey,
        hasHookPort: Boolean(process.env.ORCA_AGENT_HOOK_PORT),
        hasHookEndpoint: Boolean(process.env.ORCA_AGENT_HOOK_ENDPOINT),
        ...extra
      }) + '\n'
    )
  } catch {}
}

function findHookCommands(eventName) {
  const candidates = [join(configDir, 'settings.json'), join(home, '.claude', 'settings.json')]
  const cmds = []
  for (const file of candidates) {
    if (!existsSync(file)) continue
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf8'))
      const entries = parsed?.hooks?.[eventName]
      if (!Array.isArray(entries)) continue
      for (const entry of entries) {
        const list = Array.isArray(entry?.hooks) ? entry.hooks : [entry]
        for (const h of list) {
          if (h?.type === 'command' && typeof h.command === 'string' && h.command.trim()) {
            cmds.push({ fromProfile: file.startsWith(configDir), command: h.command })
          }
        }
      }
      if (cmds.length > 0) return cmds
    } catch {}
  }
  return cmds
}

function runHooks(eventName, transcriptPath, extraPayload = {}) {
  const cmds = findHookCommands(eventName)
  const payload = JSON.stringify({
    session_id: sid,
    transcript_path: transcriptPath,
    hook_event_name: eventName,
    cwd,
    ...extraPayload
  })
  const results = []
  for (const item of cmds) {
    const env = { ...process.env, ORCA_HOOK_AGENT_PID: String(pid) }
    const r = spawnSync(item.command, { shell: true, input: payload, encoding: 'utf8', timeout: 8000, env })
    results.push({
      fromProfile: item.fromProfile,
      status: r.status,
      error: r.error ? String(r.error.code || r.error.message) : null
    })
  }
  return results
}

const projDir = join(configDir, 'projects', 'demo')
mkdirSync(projDir, { recursive: true })
const transcriptPath = join(projDir, `${sid}.jsonl`)

if (phase === 'ready') {
  if (!existsSync(transcriptPath)) {
    writeFileSync(
      transcriptPath,
      JSON.stringify({ type: 'user', sessionId: sid, cwd, timestamp: new Date().toISOString() }) + '\n'
    )
  }
  const sessionStart = runHooks('SessionStart', transcriptPath)
  const stopHook = runHooks('Stop', transcriptPath)
  appendEvent({
    transcriptOk: existsSync(transcriptPath),
    hasProfileSettings: existsSync(join(configDir, 'settings.json')),
    hasDefaultSettings: existsSync(join(home, '.claude', 'settings.json')),
    hooks: { SessionStart: sessionStart, Stop: stopHook }
  })
} else if (phase === 'prompt') {
  appendFileSync(
    transcriptPath,
    JSON.stringify({ type: 'user', sessionId: sid, cwd, message: { content: 'hello' }, timestamp: new Date().toISOString() }) + '\n'
  )
  const promptHook = runHooks('UserPromptSubmit', transcriptPath, { prompt: 'hello' })
  const stopHook = runHooks('Stop', transcriptPath)
  appendEvent({
    transcriptOk: existsSync(transcriptPath),
    hooks: { UserPromptSubmit: promptHook, Stop: stopHook }
  })
} else {
  appendEvent()
}
