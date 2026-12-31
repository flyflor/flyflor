# 项目与规则 · project · v1

展开规则路径和当前工作目录，只有 change.finished 后切换目录。

所有样例均为独立消息片段。公共字段见 [事件信封](overview.md)。通过 request 和 turn 定位请求与回合，按 agent、span 与 parent 重建并行关系。先按实例和 id 去重。父节点和前置事件可能因过滤、晚订阅或容量限制缺失，标为未知并尝试有界回放。失败和取消终止当前操作，不能据此推断兄弟任务停止。预览和脱敏文本仅供展示，不能当作完整原文执行。

## project.discover.started

business · v1 · 开始 · 确定工作目录和指令来源。操作建立时发送，后续同一 span 只接受一个 finished、failed 或 cancelled。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `cwd` | `string` | 是 | 本次操作的绝对工作目录，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 53,
  "at": 1798632000053,
  "name": "project.discover.started",
  "level": "info",
  "layer": "business",
  "scope": "session",
  "session": "20000000-0000-4000-8000-000000000002",
  "request": "r1",
  "turn": "30000000-0000-4000-8000-000000000003",
  "agent": "40000000-0000-4000-8000-000000000004",
  "parent": "60000000-0000-4000-8000-000000000006",
  "span": "50000000-0000-4000-8000-000000000005",
  "data": {
    "cwd": "/work"
  }
}
```

## project.discover.finished

business · v1 · 完成 · 确定工作目录和指令来源。前置事件为 project.discover.started。成功完成，提交展示结果。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `root` | `string` | 是 | 最近 Git 根或当前目录，最多 8192 个代码单元 |
| `files` | `Array<string>` | 是 | 从根到当前目录的规则路径，最多 128 项，每个路径预览最多 512 个代码单元 |
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |

```json
{
  "version": 1,
  "id": 54,
  "at": 1798632000054,
  "name": "project.discover.finished",
  "level": "info",
  "layer": "business",
  "scope": "session",
  "session": "20000000-0000-4000-8000-000000000002",
  "request": "r1",
  "turn": "30000000-0000-4000-8000-000000000003",
  "agent": "40000000-0000-4000-8000-000000000004",
  "parent": "60000000-0000-4000-8000-000000000006",
  "span": "50000000-0000-4000-8000-000000000005",
  "data": {
    "root": "/work",
    "files": [
      "/work/AGENTS.md"
    ],
    "ms": 24
  }
}
```

## project.discover.failed

business · v1 · 失败 · 确定工作目录和指令来源。前置事件为 project.discover.started。操作失败，展示脱敏原因。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |
| `code` | `string` | 是 | 错误类别，取消为 CANCELLED，最多 8192 个代码单元 |
| `message` | `string` | 是 | 脱敏错误说明，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 55,
  "at": 1798632000055,
  "name": "project.discover.failed",
  "level": "error",
  "layer": "business",
  "scope": "session",
  "session": "20000000-0000-4000-8000-000000000002",
  "request": "r1",
  "turn": "30000000-0000-4000-8000-000000000003",
  "agent": "40000000-0000-4000-8000-000000000004",
  "parent": "60000000-0000-4000-8000-000000000006",
  "span": "50000000-0000-4000-8000-000000000005",
  "data": {
    "ms": 24,
    "code": "FAILED",
    "message": "Operation failed"
  }
}
```

## project.discover.cancelled

business · v1 · 取消 · 确定工作目录和指令来源。前置事件为 project.discover.started。外部取消生效，保留已发生的效果。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |
| `code` | `string` | 是 | 错误类别，取消为 CANCELLED，最多 8192 个代码单元 |
| `message` | `string` | 是 | 脱敏错误说明，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 56,
  "at": 1798632000056,
  "name": "project.discover.cancelled",
  "level": "warn",
  "layer": "business",
  "scope": "session",
  "session": "20000000-0000-4000-8000-000000000002",
  "request": "r1",
  "turn": "30000000-0000-4000-8000-000000000003",
  "agent": "40000000-0000-4000-8000-000000000004",
  "parent": "60000000-0000-4000-8000-000000000006",
  "span": "50000000-0000-4000-8000-000000000005",
  "data": {
    "ms": 24,
    "code": "CANCELLED",
    "message": "Cancelled"
  }
}
```

## project.change.started

business · v1 · 开始 · 切换当前 Agent 的工作目录。操作建立时发送，后续同一 span 只接受一个 finished、failed 或 cancelled。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `cwd` | `string` | 是 | 本次操作的绝对工作目录，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 57,
  "at": 1798632000057,
  "name": "project.change.started",
  "level": "info",
  "layer": "business",
  "scope": "session",
  "session": "20000000-0000-4000-8000-000000000002",
  "request": "r1",
  "turn": "30000000-0000-4000-8000-000000000003",
  "agent": "40000000-0000-4000-8000-000000000004",
  "parent": "60000000-0000-4000-8000-000000000006",
  "span": "50000000-0000-4000-8000-000000000005",
  "data": {
    "cwd": "/work"
  }
}
```

## project.change.finished

business · v1 · 完成 · 切换当前 Agent 的工作目录。前置事件为 project.change.started。成功完成，提交展示结果。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `cwd` | `string` | 是 | 本次操作的绝对工作目录，最多 8192 个代码单元 |
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |

```json
{
  "version": 1,
  "id": 58,
  "at": 1798632000058,
  "name": "project.change.finished",
  "level": "info",
  "layer": "business",
  "scope": "session",
  "session": "20000000-0000-4000-8000-000000000002",
  "request": "r1",
  "turn": "30000000-0000-4000-8000-000000000003",
  "agent": "40000000-0000-4000-8000-000000000004",
  "parent": "60000000-0000-4000-8000-000000000006",
  "span": "50000000-0000-4000-8000-000000000005",
  "data": {
    "cwd": "/work",
    "ms": 24
  }
}
```

## project.change.failed

business · v1 · 失败 · 切换当前 Agent 的工作目录。前置事件为 project.change.started。操作失败，展示脱敏原因。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |
| `code` | `string` | 是 | 错误类别，取消为 CANCELLED，最多 8192 个代码单元 |
| `message` | `string` | 是 | 脱敏错误说明，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 59,
  "at": 1798632000059,
  "name": "project.change.failed",
  "level": "error",
  "layer": "business",
  "scope": "session",
  "session": "20000000-0000-4000-8000-000000000002",
  "request": "r1",
  "turn": "30000000-0000-4000-8000-000000000003",
  "agent": "40000000-0000-4000-8000-000000000004",
  "parent": "60000000-0000-4000-8000-000000000006",
  "span": "50000000-0000-4000-8000-000000000005",
  "data": {
    "ms": 24,
    "code": "FAILED",
    "message": "Operation failed"
  }
}
```

## project.change.cancelled

business · v1 · 取消 · 切换当前 Agent 的工作目录。前置事件为 project.change.started。外部取消生效，保留已发生的效果。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |
| `code` | `string` | 是 | 错误类别，取消为 CANCELLED，最多 8192 个代码单元 |
| `message` | `string` | 是 | 脱敏错误说明，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 60,
  "at": 1798632000060,
  "name": "project.change.cancelled",
  "level": "warn",
  "layer": "business",
  "scope": "session",
  "session": "20000000-0000-4000-8000-000000000002",
  "request": "r1",
  "turn": "30000000-0000-4000-8000-000000000003",
  "agent": "40000000-0000-4000-8000-000000000004",
  "parent": "60000000-0000-4000-8000-000000000006",
  "span": "50000000-0000-4000-8000-000000000005",
  "data": {
    "ms": 24,
    "code": "CANCELLED",
    "message": "Cancelled"
  }
}
```

## project.rules

business · v1 · 状态或增量 · 项目规则已载入或刷新。发生在 project.discover 的执行期间，等待所属操作终态。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `files` | `Array<string>` | 是 | 从根到当前目录的规则路径，最多 128 项，每个路径预览最多 512 个代码单元 |
| `changed` | `boolean` | 是 | 与上次有效快照不同，首次为真 |
| `bytes` | `number` | 是 | UTF-8 字节数，管道事件为两路累计读取字节，图片为原始字节，非负整数 |

```json
{
  "version": 1,
  "id": 164,
  "at": 1798632000164,
  "name": "project.rules",
  "level": "info",
  "layer": "business",
  "scope": "session",
  "session": "20000000-0000-4000-8000-000000000002",
  "request": "r1",
  "turn": "30000000-0000-4000-8000-000000000003",
  "agent": "40000000-0000-4000-8000-000000000004",
  "parent": "60000000-0000-4000-8000-000000000006",
  "span": "50000000-0000-4000-8000-000000000005",
  "data": {
    "files": [
      "/work/AGENTS.md"
    ],
    "changed": true,
    "bytes": 6
  }
}
```
