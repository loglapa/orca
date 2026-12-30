// Stands in for the Claude program: writes the conversation file it would write, then runs the repository's simulated agent.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
const args = process.argv.slice(2), flag = (n) => (args.includes(n) ? args[args.indexOf(n) + 1] : args.find((x) => x.startsWith(`${n}=`))?.slice(n.length + 1))
fs.appendFileSync(process.env.CHECK_LOG ?? path.join(process.cwd(), '..', 'agent.log'), `${JSON.stringify({ args: args.slice(0, 12), dir: process.env.CLAUDE_CONFIG_DIR, cwd: process.cwd() })}\n`)
const id = flag('--session-id') ?? flag('--resume')
const home = process.env.CLAUDE_CONFIG_DIR ?? path.join(process.env.HOME ?? process.env.USERPROFILE, '.claude')
if (id && args.some((a) => a.startsWith('--input-format'))) {
  const dir = path.join(home, 'projects', process.cwd().replace(/[^a-zA-Z0-9]/g, '-')), file = path.join(dir, `${id}.jsonl`)
  fs.mkdirSync(dir, { recursive: true })
  if (!fs.existsSync(file)) fs.writeFileSync(file, `${JSON.stringify({ type: 'user', sessionId: id, cwd: process.cwd(), uuid: '00000000-0000-4000-8000-000000000001', parentUuid: null, timestamp: new Date().toISOString(), message: { role: 'user', content: 'Hello' } })}\n`)
}
const none = process.platform === 'win32' ? '\\\\.\\pipe\\no-such-panel' : path.join(process.cwd(), 'no-such-panel')
const child = spawn(process.execPath, ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', path.join(import.meta.dirname, '../../../tests/tools/native-chat-lab/agent/lab-agent-entry.ts'), 'claude', none, process.cwd(), ...args], { stdio: 'inherit' })
for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => child.kill(s))
child.on('exit', (code) => process.exit(code ?? 1))
