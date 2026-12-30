import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const [mainDir, label] = process.argv.slice(2)
if (!mainDir) throw new Error('missing mainDir')

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (p.endsWith('.js')) out.push(p)
  }
  return out
}

const files = walk(mainDir)
let targetFile = null
let src = null
for (const f of files) {
  const text = readFileSync(f, 'utf8')
  if (text.includes('ClaudeRunningPaneMoves') && text.includes('async planMove(')) {
    targetFile = f
    src = text
    break
  }
}
if (!targetFile || !src) {
  throw new Error('Could not locate ClaudeRunningPaneMoves.planMove in ' + mainDir)
}

const classIdx = src.search(/(?:class\s+ClaudeRunningPaneMoves\b|\bClaudeRunningPaneMoves\s*=\s*class\b)/)
if (classIdx < 0) throw new Error('Could not locate ClaudeRunningPaneMoves class declaration')
const planIdx = src.indexOf('async planMove(', classIdx)
if (planIdx < 0) throw new Error('Could not locate async planMove inside class')
const listConnIdx = src.indexOf('listConnectedPtys()', planIdx)
if (listConnIdx < 0) throw new Error('Could not locate listConnectedPtys after planMove')

const planBody = src.slice(planIdx, listConnIdx)

// Locate helper identifier names (may have $N suffix in bundled output)
const resolveFolderMatch = planBody.match(/const folder = ([A-Za-z0-9_$]+)\(/)
const isOnAccountMatch = planBody.match(/const onOutgoing = ([A-Za-z0-9_$]+)\(/)
const countHoldersMatch = planBody.match(/const holders = ([A-Za-z0-9_$]+)\(panes\)/)
const hostSwitchMatch = planBody.match(/const\s*\{\s*fromAccountId\s*,\s*movesHost\s*\}\s*=\s*([A-Za-z0-9_$]+)\(change\)/)
if (!resolveFolderMatch || !isOnAccountMatch || !countHoldersMatch || !hostSwitchMatch) {
  console.error('planBody preview:\n' + planBody.slice(0, 1200))
  throw new Error('Missing expected helper calls in planMove: ' + JSON.stringify({
    resolveFolder: Boolean(resolveFolderMatch),
    isOnAccount: Boolean(isOnAccountMatch),
    countHolders: Boolean(countHoldersMatch),
    hostSwitch: Boolean(hostSwitchMatch)
  }))
}
const fnResolveFolder = resolveFolderMatch[1]
const fnIsOnAccount = isOnAccountMatch[1]
const fnHostSwitch = hostSwitchMatch[1]

// 1. Snapshot connected PTYs and pre-paneOf restart notes right before `const panes = this.listPanes()`
const listPanesNeedle = 'const panes = this.listPanes()'
if (!planBody.includes(listPanesNeedle)) {
  throw new Error('Missing `const panes = this.listPanes()` in planMove')
}

const preTraceSnippet = `
const __traceFile = process.env.ORCA_PLAN_TRACE_FILE;
const __preSnapshot = __traceFile ? this.listConnectedPtys().map((__pty) => {
  const __rec = this.panes.paneKeyOf(__pty);
  const __pk = __rec ? (__pty.worktreeId + "\\0" + __rec) : null;
  const __rows = __rec ? this.panes.statusRowsOf(__rec).map((__r) => ({
    agentType: __r.agentType,
    state: __r.state,
    providerSessionOnly: Boolean(__r.providerSessionOnly),
    sid: __r.providerSession?.id ?? null,
    transcriptPath: __r.providerSession?.transcriptPath ?? null,
    executionHost: __r.executionHost ?? null,
    structuredHost: __r.structuredHost ?? null
  })) : [];
  const __savedRec = __rec ? this.panes.savedSessionOf(__pty, __rec) : undefined;
  return {
    ptyId: __pty.ptyId,
    worktreeId: __pty.worktreeId,
    launchAgent: __pty.launchAgent ?? null,
    foregroundAgent: __pty.foregroundAgent ?? null,
    isWsl: Boolean(__pty.isWsl),
    connectionId: __pty.connectionId ?? null,
    recordedPaneKey: __rec ?? null,
    inRestartingPanes: Boolean(__pk && this.restartingPanes.has(__pk)),
    restartNoteBeforePaneOf: this.restartedPanes.get(__pty.ptyId) ?? null,
    statusRows: __rows,
    savedRecord: __savedRec ? {
      agent: __savedRec.agent,
      sid: __savedRec.providerSession?.id ?? null,
      transcriptPath: __savedRec.providerSession?.transcriptPath ?? null
    } : null
  };
}) : null;
const __paneTraces = [];
const panes = this.listPanes()
`

// 2. Instrument the loop body by appending a trace entry right after `for (const pane of panes) {`
//    and recording the exact per-pane diagnostic BEFORE returning `summary`.
const loopStartNeedle = 'for (const pane of panes) {'
if (!planBody.includes(loopStartNeedle)) {
  throw new Error('Missing `for (const pane of panes) {` in planMove')
}

const perPaneTraceSnippet = `for (const pane of panes) {
if (__traceFile) {
  const __rn = this.restartedPanes.get(pane.pty.ptyId) ?? null;
  const __folder = ${fnResolveFolder}(__rn, pane.session?.transcriptPath, saved, host, process.platform);
  const __onOut = ${fnIsOnAccount}(__folder, fromAccountId, host);
  const __mayBe = !pane.session || !__folder || __onOut;
  const __held = heldPtyIds.has(pane.pty.ptyId);
  const __fgName = await this.panes.foregroundName(pane.pty.ptyId);
  const __readFg = await this.panes.readForeground(pane.pty.ptyId, "claude");
  const __team = this.panes.isAgentTeamsLead(pane.pty.ptyId);
  const __holders = pane.session ? (holders.get(pane.session.id) ?? 0) : 0;
  const __refusal = this.restarts.refusalBeforeStop(pane.pty);
  let __reason = "included";
  if ((onlyPtyIds && !onlyPtyIds.has(pane.pty.ptyId)) || pane.cannotFollow) {
    __reason = pane.cannotFollow ? "cannotFollow" : "not-in-onlyPtyIds";
  } else if (__held || __folder?.kind === "own-folder" || !__mayBe) {
    __reason = __held ? "heldPtyIds" : (__folder?.kind === "own-folder" ? "own-folder" : "not-on-outgoing");
  } else if (__readFg === false) {
    __reason = "readForeground-false";
  } else if (__readFg !== true || !pane.session || !__folder || __team || __holders > 1 || __refusal !== null) {
    const __parts = [];
    if (__readFg !== true) __parts.push("readForeground=" + String(__readFg));
    if (!pane.session) __parts.push("no-session");
    if (!__folder) __parts.push("no-folder");
    if (__team) __parts.push("agent-teams-lead");
    if (__holders > 1) __parts.push("holders=" + __holders);
    if (__refusal !== null) __parts.push("refusal=" + __refusal);
    __reason = "notMoved:" + __parts.join(",");
  } else if (policy !== "restart") {
    __reason = "ask-canRestart";
  } else {
    __reason = "restart-queued";
  }
  __paneTraces.push({
    ptyId: pane.pty.ptyId,
    paneKey: pane.paneKey,
    foregroundName: __fgName ?? null,
    readForeground: __readFg,
    restartNoteAfterPaneOf: __rn,
    session: pane.session ? { id: pane.session.id, transcriptPath: pane.session.transcriptPath ?? null } : null,
    folder: __folder ?? null,
    folderSource: __rn ? "restart-note" : (pane.session?.transcriptPath ? "hook-or-saved" : "none"),
    fromAccountId,
    onOutgoing: __onOut,
    mayBeOnOutgoing: __mayBe,
    held: __held,
    isAgentTeamsLead: __team,
    holderCount: __holders,
    refusalBeforeStop: __refusal,
    reason: __reason
  });
}
`

// 3. Emit the full trace line right before `return summary ? { summary, restart } : void 0` (or `undefined`)
const returnRe = /return summary \? \{\s*summary,\s*restart,?\s*\} : (?:void 0|undefined)/
const returnMatch = planBody.match(returnRe)
if (!returnMatch) {
  console.error('planBody tail:\n' + planBody.slice(-800))
  throw new Error('Missing planMove return statement')
}
const emitSnippet = `if (__traceFile) {
  try {
    const __fs = require("node:fs");
    const __sw = ${fnHostSwitch}(change);
    __fs.appendFileSync(__traceFile, JSON.stringify({
      kind: "planMove",
      ts: new Date().toISOString(),
      policy,
      hostSwitch,
      hostSwitches: this.hostSwitches,
      fromAccountId: __sw.fromAccountId,
      toAccountId: __sw.toAccountId,
      movesHost: __sw.movesHost,
      heldPtyIds: [...heldPtyIds],
      restartingPanes: [...this.restartingPanes],
      connectedPtys: __preSnapshot,
      panesEvaluated: __paneTraces,
      summary: summary ?? null
    }) + "\\n");
  } catch {}
}
` + returnMatch[0]

let patchedPlanBody = planBody
  .replace(listPanesNeedle, preTraceSnippet)
  .replace(loopStartNeedle, perPaneTraceSnippet)
  .replace(returnRe, emitSnippet)

// 4. Also trace `restartOnSelectedAccount` completion in the tail of the class
const classTail = src.slice(listConnIdx)
const restartMethodIdx = classTail.indexOf('async restartOnSelectedAccount(')
let patchedTail = classTail
if (restartMethodIdx >= 0) {
  const afterResultNeedle = 'ptyId = result.ptyId'
  const idxAfter = classTail.indexOf(afterResultNeedle, restartMethodIdx)
  if (idxAfter >= 0) {
    const restartLog = `if (process.env.ORCA_PLAN_TRACE_FILE) {
      try {
        require("node:fs").appendFileSync(process.env.ORCA_PLAN_TRACE_FILE, JSON.stringify({
          kind: "restart-ok",
          ts: new Date().toISOString(),
          oldPtyId: restarting,
          newPtyId: result.ptyId,
          sid: session.id,
          epoch,
          selectionEpoch: this.selectionEpoch,
          activeAccountId: this.host.getAccounts().activeAccountId
        }) + "\\n");
      } catch {}
    }
    `
    patchedTail = classTail.slice(0, idxAfter) + restartLog + classTail.slice(idxAfter)
  }
}

const patched = src.slice(0, planIdx) + patchedPlanBody + patchedTail
writeFileSync(targetFile, patched, 'utf8')
execFileSync(process.execPath, ['--check', targetFile], { stdio: 'inherit' })
console.log(`Instrumented ${label}: ${targetFile}`)
