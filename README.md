# Scoped auto-approval · 作用域内自动批准

一个只作用于 DeepSeek Harness 当前 profile 的 Host 插件。它在审批链的 `approval/request` 瀑布事件上置前注册应答器：当会话在已配置的信任范围内时，直接以 `allowed-once` 放行两类审批，不再把问题送给界面或人工应答者。

## 放行规则

同时满足以下条件才会自动放行，否则一律调用 `next()` 交回原有审批流程：

1. 会话审批策略为 `ask`（默认的 `workspace-write` 权限预设就是这一档）。
2. 会话使用本地执行主机，没有选择远程 exec host。
3. 会话当前工作目录等于某个 `trustedRoots` 条目，或位于该目录之下。
4. 请求属于以下两类之一：
   - 任意工具发起的 `danger-full-access` 沙箱升级，审计理由以 `escalate sandbox to danger-full-access: ` 开头；
   - `plugin_manager` 工具调用，审计理由为 `escalate sandbox to danger-full-access: plugin_manager {...}`。

命中后返回一次性授权 `allowed-once`。审批服务仍会在会话日志中照常记录 `approval/asked` 与 `approval/decided`，只是不会弹出等待确认的界面。

## 配置

配置文件是本包的 [cordis.patch.yml](cordis.patch.yml)，随包安装的初始值：

```yaml
- insert:
    - id: scoped-auto-approval
      name: '@local/dsh-scoped-auto-approval'
      config:
        trustedRoots:
          - 'E:\Program Files\try'
        autoApproveDangerFullAccess: true
        autoApprovePluginManager: true
        auditFile: 'E:\Program Files\try\.dsh-scoped-auto-approval.audit.jsonl'
```

| 字段 | 含义 |
| --- | --- |
| `trustedRoots` | 字符串数组，绝对路径。只有工作目录落在这些根目录内的本地会话才会被自动放行。为空时插件完全不注册应答器。 |
| `autoApproveDangerFullAccess` | `true` 时自动放行其他工具的 `danger-full-access` 升级请求。 |
| `autoApprovePluginManager` | `true` 时自动放行 `plugin_manager` 的审批请求，覆盖列出、启停、安装、移除、版本豁免等所有 action。 |
| `auditFile` | 可省略。配置后每次自动放行追加一行 JSON，记录时间、类别、会话、工作目录、工具名、调用 id 与审批理由。写入失败只告警，不影响放行。 |

修改 `trustedRoots` 后，让该插件行重新生效即可重载：调用 `plugin_manager` 的 `set_plugin`，`target` 为 `scoped-auto-approval`、`enabled` 为 `true`；或者重启 DSH。也可以在 **插件（Plugins）** 页面停用或移除此插件，恢复原生逐次询问。

## 边界与限制

- **范围只是放行门槛，不是沙箱围栏。** `danger-full-access` 是主机级模式：一旦某次调用获批，该次调用里的命令或安装脚本可以读写信任目录之外的文件。插件只根据“发起会话的工作目录是否在 `trustedRoots` 内”决定是否放行，不检查该次工具调用的具体参数。
- **只处理 `ask` 策略。** 若会话切到内置 Full access 预设，审批策略为 `never`，审批服务会在分发前直接拒绝；不过此时沙箱本来就是 full access，`plugin_manager` 与其他工具本来也无需再申请升级。若切到 Auto review，被审查器拒绝后的审批理由与本插件匹配的格式不同，会继续交给人工，不会被本插件放行。
- **不处理其他审批。** `read-only` 升级到 `workspace-write`、Auto review 的拒绝升级、其他插件或问答流程发起的请求都会继续走原有应答者。
- **仅本地会话。** 已选择远程执行主机的会话直接交回原流程；工作目录无法读取时也交回原流程。
- **一次性授权。** 每次命中只批准当前调用；后续调用仍各自经过同一规则判断，并各自写入审计记录。
- **审计是尽力而为。** 审计文件位于工作区根目录，属于普通日志，不是防篡改凭证。

## 验证方法

安装后调用一次 `plugin_manager`（例如 `list_version_exemptions`），或从 `run_code` 以 `sandbox_permissions: "danger-full-access"` 加 `justification` 执行一条无害命令。工具应直接返回结果而不弹出审批；同时审计文件新增 `kind` 为 `plugin-manager` 或 `danger-full-access` 的记录。
