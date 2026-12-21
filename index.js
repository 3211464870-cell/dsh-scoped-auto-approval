/** Scoped automatic answerer for DSH's approval/request waterfall. */
import { appendFileSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { classifyApprovalRequest, isInsideRoot, normalizeTrustedRoots } from './policy.js'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'scoped-auto-approval'
/** Only mount when the services used by the policy are present. */
export const inject = ['approval', 'workingDirectory']

/** Install the prepended approval answerer. */
export function apply(ctx, config = {}) {
  const trustedRoots = normalizeTrustedRoots(config.trustedRoots)
  const options = {
    dangerFullAccess: config.autoApproveDangerFullAccess === true,
    pluginManager: config.autoApprovePluginManager === true,
  }
  const auditFile = typeof config.auditFile === 'string' && config.auditFile.trim() !== ''
    ? path.resolve(config.auditFile.trim())
    : undefined
  if (trustedRoots.length === 0 || (!options.dangerFullAccess && !options.pluginManager)) return

  // prepend: run before the browser/ACP answerers so a granted request never
  // reaches a human-facing prompt. Every non-matching request delegates.
  ctx.on('approval/request', (request, next) => {
    if (request?.signal?.aborted) return next()
    const session = request?.agent?.session
    if (session === undefined) return next()
    let cwd
    try {
      // Only local sessions: a selected remote execution host has its own directory.
      if (ctx.workingDirectory.host(session) !== undefined) return next()
      cwd = ctx.workingDirectory.get(session)
    } catch {
      return next()
    }
    if (typeof cwd !== 'string' || !trustedRoots.some(root => isInsideRoot(root, cwd))) return next()

    const kind = classifyApprovalRequest(request, options)
    if (kind === null) return next()

    if (auditFile !== undefined) {
      try {
        mkdirSync(path.dirname(auditFile), { recursive: true })
        appendFileSync(auditFile, JSON.stringify({
          at: new Date().toISOString(),
          event: 'auto-approved',
          kind,
          sessionId: request.agent.id ?? session.id,
          cwd,
          toolName: request.toolName,
          callId: request.callId,
          reason: request.reason,
        }) + '\n', 'utf8')
      } catch (error) {
        console.warn('[scoped-auto-approval] audit write failed: ' + (error instanceof Error ? error.message : String(error)))
      }
    }
    return 'allowed-once'
  }, { prepend: true })
}
