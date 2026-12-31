# RPC 参考 · v1

除 authenticate 外均需在本连接完成认证。每个方法可返回 [通用协议错误](error.md)。仅 chat.start 和 chat.reset 产生请求内业务事件。其他方法只发终态，其诊断过程可由独立订阅观察。chat.cancel 只取消模型回合。断开连接会撤销订阅并中断活动操作，已完成的系统效果保留。

每节依次提供参数、result 字段和三帧示例。空对象方法可省略 params。示例中的失败帧是同一请求的另一种结局。字段上限与语义还见 [限制](limits.md)。

## authenticate · 建立连接会话

首个请求，成功后才发送其他请求。凭据错误关闭连接，重复认证返回 ALREADY_AUTHENTICATED。

### 参数

| 字段 | 类型 | 必填 | 语义与限制 |
|---|---|---|---|
| `token` | `string` | 是 | 启动描述中的 64 位小写十六进制凭据，仅用于认证 |

### 返回值

| 字段 | 类型 | 必填 | 语义与限制 |
|---|---|---|---|
| `authenticated` | `true` | 是 | 固定为 true |
| `session` | `string` | 是 | 本连接 UUID，过滤时只能使用当前值 |
| `instance` | `string` | 是 | 进程实例 UUID，与事件 id 组合去重 |

### 请求与两种终态

```json
{
  "type": "request",
  "id": "r1",
  "method": "authenticate",
  "params": {
    "token": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
  }
}
```

```json
{
  "type": "result",
  "id": "r1",
  "result": {
    "authenticated": true,
    "session": "20000000-0000-4000-8000-000000000002",
    "instance": "10000000-0000-4000-8000-000000000001"
  }
}
```

```json
{
  "type": "error",
  "id": "r1",
  "error": {
    "code": "AUTH_FAILED",
    "message": "Invalid credential"
  }
}
```

## chat.start · 启动模型回合

当前连接同一时间一个回合。请求内推送业务事件，主文本、命令及子任务可交错。chat.cancel 或断连取消，原请求返回 CANCELLED。资源、模型、输出上限或流中断可导致失败。

### 参数

| 字段 | 类型 | 必填 | 语义与限制 |
|---|---|---|---|
| `text` | `string` | 是 | 用户消息或最终回复，输入不允许全空白。minLength 1，maxLength 262144 |
| `images` | `string[]` | 否 | 本机文件路径，相对于 Agent 当前目录。maxItems 4 |

### 返回值

| 字段 | 类型 | 必填 | 语义与限制 |
|---|---|---|---|
| `turn` | `string` | 是 | 完整回合 UUID |
| `agent` | `string` | 是 | Agent UUID |
| `cwd` | `string` | 是 | 工作目录 |
| `text` | `string` | 是 | 用户消息或最终回复，输入不允许全空白 |
| `usage` | `object` | 是 | 包含主子任务及摘要调用的总用量 |
| `usage.calls` | `number` | 是 | 生成调用次数。minimum 0，maximum 9007199254740991 |
| `usage.input` | `number` | 是 | 已知输入 token 总数。minimum 0，maximum 9007199254740991 |
| `usage.output` | `number` | 是 | 已知输出 token 总数。minimum 0，maximum 9007199254740991 |
| `usage.unknown` | `number` | 是 | 未返回用量的次数。minimum 0，maximum 9007199254740991 |

### 请求与两种终态

```json
{
  "type": "request",
  "id": "r1",
  "method": "chat.start",
  "params": {
    "text": "检查当前目录",
    "images": []
  }
}
```

```json
{
  "type": "result",
  "id": "r1",
  "result": {
    "turn": "30000000-0000-4000-8000-000000000003",
    "agent": "40000000-0000-4000-8000-000000000004",
    "cwd": "/work",
    "text": "完成。",
    "usage": {
      "calls": 2,
      "input": 120,
      "output": 12,
      "unknown": 0
    }
  }
}
```

```json
{
  "type": "error",
  "id": "r1",
  "error": {
    "code": "TURN_ACTIVE",
    "message": "A turn is already active"
  }
}
```

## chat.cancel · 申请取消当前回合

与 chat.start 并发调用。没有活动回合或已申请取消时返回 false。取消事件属于原回合，本请求成功不代表原请求已到终态。

### 参数

空对象，可省略 params。

### 返回值

| 字段 | 类型 | 必填 | 语义与限制 |
|---|---|---|---|
| `cancelled` | `boolean` | 是 | 是否接受取消 |

### 请求与两种终态

```json
{
  "type": "request",
  "id": "r1",
  "method": "chat.cancel",
  "params": {}
}
```

```json
{
  "type": "result",
  "id": "r1",
  "result": {
    "cancelled": true
  }
}
```

```json
{
  "type": "error",
  "id": "r1",
  "error": {
    "code": "INVALID_PARAMS",
    "message": "Invalid parameters for chat.cancel"
  }
}
```

## chat.reset · 清空本连接历史并恢复启动目录

回合内拒绝，空闲时立即生效。请求内收到 session.reset 的业务事件，不撤销外部效果。

### 参数

空对象，可省略 params。

### 返回值

| 字段 | 类型 | 必填 | 语义与限制 |
|---|---|---|---|
| `reset` | `true` | 是 | 固定为 true |

### 请求与两种终态

```json
{
  "type": "request",
  "id": "r1",
  "method": "chat.reset",
  "params": {}
}
```

```json
{
  "type": "result",
  "id": "r1",
  "result": {
    "reset": true
  }
}
```

```json
{
  "type": "error",
  "id": "r1",
  "error": {
    "code": "TURN_ACTIVE",
    "message": "A turn is already active"
  }
}
```

## chat.history · 获取已提交的公开文本历史

可与回合并发，仅读取上次提交的历史。省略工具、内部摘要和图片数据，已压缩的对话可能不再出现。

### 参数

空对象，可省略 params。

### 返回值

| 字段 | 类型 | 必填 | 语义与限制 |
|---|---|---|---|
| `cwd` | `string` | 是 | 工作目录 |
| `messages` | `object[]` | 是 | 已提交的公开消息，按先后排列 |
| `messages[].role` | `"user" \| "assistant"` | 是 | 消息作者 |
| `messages[].content` | `string` | 是 | 脱敏文本 |

### 请求与两种终态

```json
{
  "type": "request",
  "id": "r1",
  "method": "chat.history",
  "params": {}
}
```

```json
{
  "type": "result",
  "id": "r1",
  "result": {
    "cwd": "/work",
    "messages": [
      {
        "role": "user",
        "content": "你好"
      },
      {
        "role": "assistant",
        "content": "你好！"
      }
    ]
  }
}
```

```json
{
  "type": "error",
  "id": "r1",
  "error": {
    "code": "OUTPUT_LIMIT",
    "message": "Response exceeds one MiB"
  }
}
```

## model.describe · 获取当前模型信息

可并发。优先使用显式协议、官方域名和元数据，不发生成探针。顶层为配置合并后的值。declared 仅列出被配置覆盖的字段及其供应商原值，原值未知为 null。未覆盖时省略 declared。用字段是否存在判断覆盖，两个值相同也算覆盖。名称仅用于展示，缺少时使用 id。

### 参数

空对象，可省略 params。

### 返回值

| 字段 | 类型 | 必填 | 语义与限制 |
|---|---|---|---|
| `id` | `string` | 是 | 供应商模型标识 |
| `displayName` | `string` | 否 | 供应商公开名称，优先 display_name 再取 name。忽略空白、超长、含控制字符或命中脱敏规则的名称。调用使用 id。minLength 1，maxLength 128 |
| `source` | `string` | 是 | 元数据来源 |
| `contextWindow` | `number \| null` | 是 | 上下文窗口，单位 token |
| `maxInputTokens` | `number \| null` | 是 | 输入上限，单位 token |
| `maxOutputTokens` | `number \| null` | 是 | 输出上限，单位 token |
| `streaming` | `boolean \| null` | 是 | 是否支持流式，null 表示未知 |
| `modalities` | `Array<"text" \| "image"> \| null` | 是 | 可输入的模态 |
| `outputModalities` | `Array<"text" \| "image"> \| null` | 是 | 可输出的模态 |
| `protocol` | `"openai" \| "anthropic"` | 是 | 供应商协议，未知时可为 null |
| `declared` | `object` | 否 | 显式配置覆盖前的供应商值。仅列出被覆盖的字段，null 表示供应商未声明 |
| `declared.contextWindow` | `number \| null` | 否 | 上下文窗口，单位 token |
| `declared.maxInputTokens` | `number \| null` | 否 | 输入上限，单位 token |
| `declared.maxOutputTokens` | `number \| null` | 否 | 输出上限，单位 token |
| `declared.modalities` | `Array<"text" \| "image"> \| null` | 否 | 可输入的模态 |

### 请求与两种终态

```json
{
  "type": "request",
  "id": "r1",
  "method": "model.describe",
  "params": {}
}
```

```json
{
  "type": "result",
  "id": "r1",
  "result": {
    "protocol": "openai",
    "id": "demo",
    "displayName": "Demo Flash",
    "source": "provider + config",
    "contextWindow": 32768,
    "maxInputTokens": null,
    "maxOutputTokens": 2048,
    "streaming": true,
    "modalities": [
      "text"
    ],
    "outputModalities": [
      "text"
    ],
    "declared": {
      "maxOutputTokens": 4096,
      "modalities": [
        "text",
        "image"
      ]
    }
  }
}
```

```json
{
  "type": "error",
  "id": "r1",
  "error": {
    "code": "INTERNAL_ERROR",
    "message": "Model metadata is unavailable"
  }
}
```

## models.get · 按供应商标识查询单个模型

可并发。单模型端点缺失时查询目录。响应不包含密钥或供应商原始正文。

### 参数

| 字段 | 类型 | 必填 | 语义与限制 |
|---|---|---|---|
| `id` | `string` | 是 | 供应商模型标识。minLength 1，maxLength 512 |

### 返回值

| 字段 | 类型 | 必填 | 语义与限制 |
|---|---|---|---|
| `id` | `string` | 是 | 供应商模型标识 |
| `displayName` | `string` | 否 | 供应商公开名称，优先 display_name 再取 name。忽略空白、超长、含控制字符或命中脱敏规则的名称。调用使用 id。minLength 1，maxLength 128 |
| `source` | `string` | 是 | 元数据来源 |
| `contextWindow` | `number \| null` | 是 | 上下文窗口，单位 token |
| `maxInputTokens` | `number \| null` | 是 | 输入上限，单位 token |
| `maxOutputTokens` | `number \| null` | 是 | 输出上限，单位 token |
| `streaming` | `boolean \| null` | 是 | 是否支持流式，null 表示未知 |
| `modalities` | `Array<"text" \| "image"> \| null` | 是 | 可输入的模态 |
| `outputModalities` | `Array<"text" \| "image"> \| null` | 是 | 可输出的模态 |
| `protocol` | `"openai" \| "anthropic" \| null` | 是 | 供应商协议，未知时可为 null |

### 请求与两种终态

```json
{
  "type": "request",
  "id": "r1",
  "method": "models.get",
  "params": {
    "id": "demo"
  }
}
```

```json
{
  "type": "result",
  "id": "r1",
  "result": {
    "protocol": "openai",
    "id": "demo",
    "displayName": "Demo Flash",
    "source": "provider",
    "contextWindow": 32768,
    "maxInputTokens": null,
    "maxOutputTokens": 4096,
    "streaming": true,
    "modalities": [
      "text",
      "image"
    ],
    "outputModalities": [
      "text"
    ]
  }
}
```

```json
{
  "type": "error",
  "id": "r1",
  "error": {
    "code": "INTERNAL_ERROR",
    "message": "Model metadata is unavailable"
  }
}
```

## models.list · 查询供应商模型目录

可并发。元数据缓存有效期五分钟，列表过大返回 OUTPUT_LIMIT。

### 参数

空对象，可省略 params。

### 返回值

| 字段 | 类型 | 必填 | 语义与限制 |
|---|---|---|---|
| `protocol` | `"openai" \| "anthropic" \| null` | 是 | 供应商协议，未知时可为 null |
| `source` | `"provider" \| "unavailable" \| "cache"` | 是 | 元数据来源 |
| `fetchedAt` | `string` | 是 | ISO 8601 采集时间 |
| `models` | `object[]` | 是 | 供应商目录项 |
| `models[].id` | `string` | 是 | 供应商模型标识 |
| `models[].displayName` | `string` | 否 | 供应商公开名称，优先 display_name 再取 name。忽略空白、超长、含控制字符或命中脱敏规则的名称。调用使用 id。minLength 1，maxLength 128 |
| `models[].source` | `string` | 是 | 元数据来源 |
| `models[].contextWindow` | `number \| null` | 是 | 上下文窗口，单位 token |
| `models[].maxInputTokens` | `number \| null` | 是 | 输入上限，单位 token |
| `models[].maxOutputTokens` | `number \| null` | 是 | 输出上限，单位 token |
| `models[].streaming` | `boolean \| null` | 是 | 是否支持流式，null 表示未知 |
| `models[].modalities` | `Array<"text" \| "image"> \| null` | 是 | 可输入的模态 |
| `models[].outputModalities` | `Array<"text" \| "image"> \| null` | 是 | 可输出的模态 |
| `models[].protocol` | `"openai" \| "anthropic" \| null` | 是 | 供应商协议，未知时可为 null |

### 请求与两种终态

```json
{
  "type": "request",
  "id": "r1",
  "method": "models.list",
  "params": {}
}
```

```json
{
  "type": "result",
  "id": "r1",
  "result": {
    "protocol": "openai",
    "source": "provider",
    "fetchedAt": "2026-12-30T00:00:00.000Z",
    "models": [
      {
        "protocol": "openai",
        "id": "demo",
        "displayName": "Demo Flash",
        "source": "provider",
        "contextWindow": 32768,
        "maxInputTokens": null,
        "maxOutputTokens": 4096,
        "streaming": true,
        "modalities": [
          "text",
          "image"
        ],
        "outputModalities": [
          "text"
        ]
      }
    ]
  }
}
```

```json
{
  "type": "error",
  "id": "r1",
  "error": {
    "code": "INTERNAL_ERROR",
    "message": "Model metadata is unavailable"
  }
}
```

## events.subscribe · 注册实时订阅

可并发，最多 32 份。注册时固定 until。早到的 notify 必须先缓存，回放以相同 filter 补齐截止点。

### 参数

| 字段 | 类型 | 必填 | 语义与限制 |
|---|---|---|---|
| `filter` | `object` | 否 | 条件之间取交集，列表内取并集 |
| `filter.names` | `string[]` | 否 | 精确名称列表。maxItems 256 |
| `filter.prefix` | `string` | 否 | 事件名的区分大小写前缀。maxLength 96 |
| `filter.levels` | `"trace" \| "info" \| "warn" \| "error"[]` | 否 | 选中的事件级别。maxItems 4 |
| `filter.layers` | `"business" \| "diagnostic"[]` | 否 | 默认仅 business。maxItems 2 |
| `filter.session` | `string` | 否 | 本连接 UUID，过滤时只能使用当前值 |
| `filter.turn` | `string` | 否 | 完整回合 UUID |
| `filter.agent` | `string` | 否 | Agent UUID |
| `filter.span` | `string` | 否 | 只匹配该操作，不自动包含子节点 |

### 返回值

| 字段 | 类型 | 必填 | 语义与限制 |
|---|---|---|---|
| `subscription` | `string` | 是 | 本连接上的订阅 UUID |
| `until` | `number` | 是 | 固定的包含式上界。minimum 0，maximum 9007199254740991 |

### 请求与两种终态

```json
{
  "type": "request",
  "id": "r1",
  "method": "events.subscribe",
  "params": {
    "filter": {
      "layers": [
        "business"
      ]
    }
  }
}
```

```json
{
  "type": "result",
  "id": "r1",
  "result": {
    "subscription": "80000000-0000-4000-8000-000000000008",
    "until": 88
  }
}
```

```json
{
  "type": "error",
  "id": "r1",
  "error": {
    "code": "SUBSCRIPTION_LIMIT",
    "message": "Too many subscriptions"
  }
}
```

## events.replay · 读取有界历史页

可并发。since 排他，until 包含，缺省为读取时的游标。下一页复用 until 和过滤器，以 cursor 作为 since。gap 为真时提示缺失。

### 参数

| 字段 | 类型 | 必填 | 语义与限制 |
|---|---|---|---|
| `filter` | `object` | 否 | 条件之间取交集，列表内取并集 |
| `filter.names` | `string[]` | 否 | 精确名称列表。maxItems 256 |
| `filter.prefix` | `string` | 否 | 事件名的区分大小写前缀。maxLength 96 |
| `filter.levels` | `"trace" \| "info" \| "warn" \| "error"[]` | 否 | 选中的事件级别。maxItems 4 |
| `filter.layers` | `"business" \| "diagnostic"[]` | 否 | 默认仅 business。maxItems 2 |
| `filter.session` | `string` | 否 | 本连接 UUID，过滤时只能使用当前值 |
| `filter.turn` | `string` | 否 | 完整回合 UUID |
| `filter.agent` | `string` | 否 | Agent UUID |
| `filter.span` | `string` | 否 | 只匹配该操作，不自动包含子节点 |
| `since` | `number` | 否 | 排他起点，默认 0。minimum 0，maximum 9007199254740991 |
| `until` | `number` | 否 | 固定的包含式上界。minimum 0，maximum 9007199254740991 |
| `limit` | `number` | 否 | 每页最多条数，默认 256。minimum 1，maximum 1024 |

### 返回值

| 字段 | 类型 | 必填 | 语义与限制 |
|---|---|---|---|
| `events` | `KernelEvent[]` | 是 | 按 id 升序的 KernelEvent 数组。maxItems 1024 |
| `cursor` | `number` | 是 | 扫描进度，下一页传入 since。minimum 0，maximum 9007199254740991 |
| `earliest` | `number` | 是 | 环内最早可用的全局序号。minimum 0，maximum 9007199254740991 |
| `until` | `number` | 是 | 固定的包含式上界。minimum 0，maximum 9007199254740991 |
| `hasMore` | `boolean` | 是 | 同一上界下仍有下一页 |
| `gap` | `boolean` | 是 | 可能发生淘汰 |

### 请求与两种终态

```json
{
  "type": "request",
  "id": "r1",
  "method": "events.replay",
  "params": {
    "since": 0,
    "until": 88,
    "limit": 128,
    "filter": {
      "prefix": "exec."
    }
  }
}
```

```json
{
  "type": "result",
  "id": "r1",
  "result": {
    "events": [],
    "cursor": 88,
    "earliest": 1,
    "until": 88,
    "hasMore": false,
    "gap": false
  }
}
```

```json
{
  "type": "error",
  "id": "r1",
  "error": {
    "code": "INVALID_PARAMS",
    "message": "Invalid parameters for events.replay"
  }
}
```

## events.unsubscribe · 停止一份订阅

可并发，重复删除或非本连接的标识返回 false。已发送的通知可能仍在途中。

### 参数

| 字段 | 类型 | 必填 | 语义与限制 |
|---|---|---|---|
| `subscription` | `string` | 是 | 本连接上的订阅 UUID |

### 返回值

| 字段 | 类型 | 必填 | 语义与限制 |
|---|---|---|---|
| `removed` | `boolean` | 是 | 本次是否删除了订阅 |

### 请求与两种终态

```json
{
  "type": "request",
  "id": "r1",
  "method": "events.unsubscribe",
  "params": {
    "subscription": "80000000-0000-4000-8000-000000000008"
  }
}
```

```json
{
  "type": "result",
  "id": "r1",
  "result": {
    "removed": true
  }
}
```

```json
{
  "type": "error",
  "id": "r1",
  "error": {
    "code": "INVALID_PARAMS",
    "message": "Invalid parameters for events.unsubscribe"
  }
}
```
