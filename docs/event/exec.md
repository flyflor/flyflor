# 命令执行 · exec · v1

合并两个流时按 sequence 排序，分别着色。非零退出码仍是完成，截断后不要自行补跑。

所有样例均为独立消息片段。公共字段见 [事件信封](overview.md)。通过 request 和 turn 定位请求与回合，按 agent、span 与 parent 重建并行关系。先按实例和 id 去重。父节点和前置事件可能因过滤、晚订阅或容量限制缺失，标为未知并尝试有界回放。失败和取消终止当前操作，不能据此推断兄弟任务停止。预览和脱敏文本仅供展示，不能当作完整原文执行。

## exec.run.started

business · v1 · 开始 · 在指定目录运行系统命令。操作建立时发送，后续同一 span 只接受一个 finished、failed 或 cancelled。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `command` | `string` | 是 | 经过脱敏的命令，最多 8192 个代码单元 |
| `cwd` | `string` | 是 | 本次操作的绝对工作目录，最多 8192 个代码单元 |
| `shell` | `string` | 是 | 系统 Shell 的程序路径，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 105,
  "at": 1798632000105,
  "name": "exec.run.started",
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
    "command": "pwd",
    "cwd": "/work",
    "shell": "/bin/sh"
  }
}
```

## exec.run.finished

business · v1 · 完成 · 在指定目录运行系统命令。前置事件为 exec.run.started。成功完成，提交展示结果。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `exitCode` | `number \| null` | 是 | 系统退出码，因信号结束可为 null |
| `signal` | `string \| null` | 是 | 终止信号，正常退出为 null |
| `bytes` | `number` | 是 | UTF-8 字节数，管道事件为两路累计读取字节，图片为原始字节，非负整数 |
| `truncated` | `boolean` | 是 | 是否超过保留上限。子任务表示单项摘要被缩短，工具结果包括汇总数组超限或其中的子摘要已缩短 |
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |

```json
{
  "version": 1,
  "id": 106,
  "at": 1798632000106,
  "name": "exec.run.finished",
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
    "exitCode": 0,
    "signal": null,
    "bytes": 6,
    "truncated": false,
    "ms": 24
  }
}
```

## exec.run.failed

business · v1 · 失败 · 在指定目录运行系统命令。前置事件为 exec.run.started。操作失败，展示脱敏原因。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |
| `code` | `string` | 是 | 错误类别，取消为 CANCELLED，最多 8192 个代码单元 |
| `message` | `string` | 是 | 脱敏错误说明，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 107,
  "at": 1798632000107,
  "name": "exec.run.failed",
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

## exec.run.cancelled

business · v1 · 取消 · 在指定目录运行系统命令。前置事件为 exec.run.started。外部取消生效，保留已发生的效果。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |
| `code` | `string` | 是 | 错误类别，取消为 CANCELLED，最多 8192 个代码单元 |
| `message` | `string` | 是 | 脱敏错误说明，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 108,
  "at": 1798632000108,
  "name": "exec.run.cancelled",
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

## exec.output

business · v1 · 状态或增量 · 追加命令的一段输出。发生在 exec.run 的执行期间，等待所属操作终态。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `stream` | `"stdout" \| "stderr"` | 是 | stdout 或 stderr |
| `sequence` | `number` | 是 | 本操作内从 0 起递增，命令两个流共享，非负整数 |
| `bytes` | `number` | 是 | UTF-8 字节数，管道事件为两路累计读取字节，图片为原始字节，非负整数 |
| `text` | `string` | 是 | 可直接追加的脱敏文本，每段最多 4096 个 UTF-16 代码单元，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 174,
  "at": 1798632000174,
  "name": "exec.output",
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
    "stream": "stdout",
    "sequence": 0,
    "bytes": 6,
    "text": "/work\n"
  }
}
```

## exec.truncated

business · v1 · 状态或增量 · 命令达到输出限制，后续只统计字节。发生在 exec.run 的执行期间，等待所属操作终态。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `limit` | `number` | 是 | exec 为原始字节上限，context 为输入 token 上限，非负整数 |

```json
{
  "version": 1,
  "id": 175,
  "at": 1798632000175,
  "name": "exec.truncated",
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
    "limit": 120000
  }
}
```
