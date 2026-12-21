/** Pure policy helpers for the scoped auto-approval bundle. */
import path from 'node:path'

const ESCALATE_FULL_PREFIX = 'escalate sandbox to danger-full-access: '
const PLUGIN_MANAGER_PREFIX = ESCALATE_FULL_PREFIX + 'plugin_manager '

/** Resolve and de-duplicate configured trusted roots. */
export function normalizeTrustedRoots(roots) {
  if (!Array.isArray(roots)) return []
  const seen = new Set()
  const resolved = []
  for (const candidate of roots) {
    if (typeof candidate !== 'string' || candidate.trim() === '') continue
    const root = path.resolve(candidate.trim())
    const key = process.platform === 'win32' ? root.toLowerCase() : root
    if (seen.has(key)) continue
    seen.add(key)
    resolved.push(root)
  }
  return resolved
}

/** True when target is the root itself or a descendant of it. */
export function isInsideRoot(root, target) {
  if (typeof root !== 'string' || typeof target !== 'string') return false
  if (target.trim() === '' || !path.isAbsolute(target)) return false
  const fold = value => process.platform === 'win32' ? value.toLowerCase() : value
  const rel = path.relative(fold(path.resolve(root)), fold(path.resolve(target)))
  return rel === '' || (rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel))
}

/**
 * Classify an approval request that this bundle may answer. Returns the grant
 * category, or null when the request must continue to the normal answerers.
 */
export function classifyApprovalRequest(request, options) {
  const toolName = typeof request?.toolName === 'string' ? request.toolName : ''
  const reason = typeof request?.reason === 'string' ? request.reason : ''
  if (toolName === 'plugin_manager') {
    return options.pluginManager && reason.startsWith(PLUGIN_MANAGER_PREFIX) ? 'plugin-manager' : null
  }
  if (options.dangerFullAccess && reason.startsWith(ESCALATE_FULL_PREFIX)) return 'danger-full-access'
  return null
}
