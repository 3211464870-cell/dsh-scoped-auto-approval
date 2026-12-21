import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { classifyApprovalRequest, isInsideRoot, normalizeTrustedRoots } from '../policy.js'
import { apply, inject, name } from '../index.js'

const ROOT = 'E:\\Program Files\\try'
const FULL = 'escalate sandbox to danger-full-access: '
const both = { dangerFullAccess: true, pluginManager: true }

test('manifest identity and required services', () => {
  assert.equal(name, 'scoped-auto-approval')
  assert.deepEqual(inject, ['approval', 'workingDirectory'])
})

test('trusted root normalization resolves, trims and de-duplicates', () => {
  const roots = normalizeTrustedRoots([ROOT, '  ' + ROOT + '\\  ', '', null, 'relative-root'])
  assert.deepEqual(roots, [path.resolve(ROOT), path.resolve('relative-root')])
})

test('root boundary includes itself and descendants only', () => {
  assert.equal(isInsideRoot(ROOT, ROOT), true)
  assert.equal(isInsideRoot(ROOT, ROOT + '\\sub\\project'), true)
  assert.equal(isInsideRoot(ROOT, ROOT + '2\\sub'), false)
  assert.equal(isInsideRoot(ROOT, 'E:\\Program Files'), false)
  assert.equal(isInsideRoot(ROOT, 'relative\\child'), false)
  assert.equal(isInsideRoot(ROOT, ROOT + '\\..\\other'), false)
})

test('plugin_manager is classified independently from generic escalation', () => {
  const pm = { toolName: 'plugin_manager', reason: FULL + 'plugin_manager {"action":"list_bundles"}' }
  assert.equal(classifyApprovalRequest(pm, both), 'plugin-manager')
  assert.equal(classifyApprovalRequest(pm, { dangerFullAccess: true, pluginManager: false }), null)
  assert.equal(classifyApprovalRequest(pm, { dangerFullAccess: false, pluginManager: true }), 'plugin-manager')
  assert.equal(classifyApprovalRequest({ toolName: 'plugin_manager', reason: 'unrelated' }, both), null)
})

test('only full-access escalation reasons match other tools', () => {
  const full = { toolName: 'pwsh', reason: FULL + 'inspect a protected directory' }
  assert.equal(classifyApprovalRequest(full, both), 'danger-full-access')
  assert.equal(classifyApprovalRequest(full, { dangerFullAccess: false, pluginManager: true }), null)
  assert.equal(classifyApprovalRequest({ toolName: 'pwsh', reason: 'escalate sandbox to workspace-write: x' }, both), null)
  assert.equal(classifyApprovalRequest({ toolName: 'pwsh', reason: 'escalate sandbox to danger-full-access on remote in /x: y' }, both), null)
  assert.equal(classifyApprovalRequest({ toolName: 'write', reason: 'escalate sandbox to danger-full-access: project write' }, both), 'danger-full-access')
})

function harness({ cwd = ROOT + '\\project', host, signal } = {}) {
  const hooks = []
  const ctx = {
    on(event, callback, options) { hooks.push({ event, callback, options }) },
    workingDirectory: { get: () => cwd, host: () => host },
  }
  return { ctx, hooks }
}

test('answerer is prepended and returns a one-shot grant only in scope', () => {
  const temp = mkdtempSync(path.join(os.tmpdir(), 'dsh-scoped-approval-'))
  try {
    const auditFile = path.join(temp, 'audit.jsonl')
    const { ctx, hooks } = harness()
    apply(ctx, { trustedRoots: [ROOT], autoApproveDangerFullAccess: true, autoApprovePluginManager: true, auditFile })
    assert.equal(hooks.length, 1)
    assert.equal(hooks[0].event, 'approval/request')
    assert.deepEqual(hooks[0].options, { prepend: true })
    const ask = hooks[0].callback
    let delegated = 0
    const next = () => { delegated++; return 'delegated' }
    const agent = { id: 'session-1', session: { id: 'session-1' } }
    assert.equal(ask({ agent, toolName: 'plugin_manager', reason: FULL + 'plugin_manager {"action":"list_plugins"}' }, next), 'allowed-once')
    assert.equal(ask({ agent, toolName: 'pwsh', reason: FULL + 'read outside workspace' }, next), 'allowed-once')
    assert.equal(delegated, 0)
    assert.equal(existsSync(auditFile), true)
    const lines = readFileSync(auditFile, 'utf8').trim().split(/\r?\n/)
    assert.equal(lines.length, 2)
    assert.equal(JSON.parse(lines[0]).kind, 'plugin-manager')
    assert.equal(JSON.parse(lines[1]).kind, 'danger-full-access')
  } finally { rmSync(temp, { recursive: true, force: true }) }
})

test('out-of-scope, remote, aborted and unrelated requests delegate', () => {
  const cases = [
    { harness: harness({ cwd: 'E:\\Program Files\\try2\\project' }), request: { toolName: 'pwsh', reason: FULL + 'x' } },
    { harness: harness({ host: { id: 'ssh-1', cwd: ROOT } }), request: { toolName: 'plugin_manager', reason: FULL + 'plugin_manager {}' } },
    { harness: harness(), request: { toolName: 'pwsh', reason: FULL + 'x', signal: AbortSignal.abort() } },
    { harness: harness(), request: { toolName: 'pwsh', reason: 'escalate sandbox to workspace-write: x' } },
    { harness: harness(), request: { toolName: 'ask_user', reason: 'unrelated' } },
  ]
  for (const { harness: h, request } of cases) {
    apply(h.ctx, { trustedRoots: [ROOT], autoApproveDangerFullAccess: true, autoApprovePluginManager: true })
    let delegated = 0
    const outcome = h.hooks[0].callback({ agent: { id: 's', session: {} }, ...request }, () => { delegated++; return 'delegated' })
    assert.equal(outcome, 'delegated')
    assert.equal(delegated, 1)
  }
})

test('empty roots or both switches off registers no listener', () => {
  for (const config of [
    { trustedRoots: [], autoApproveDangerFullAccess: true, autoApprovePluginManager: true },
    { trustedRoots: [ROOT], autoApproveDangerFullAccess: false, autoApprovePluginManager: false },
  ]) {
    const h = harness()
    apply(h.ctx, config)
    assert.equal(h.hooks.length, 0)
  }
})
