# 错误处理

客户端按 code 分支，message 用作脱敏提示。id 为 null 时不要把错误分配给任意待处理请求。active id 冲突可能由非法参数帧触发，仍按重复处理。

| 错误码 | 含义与响应 |
|---|---|
| INVALID_JSON、INVALID_REQUEST、INVALID_TRACE | 修正 JSON、封装字段或小写 UUID v4 |
| INVALID_PARAMS | 字段有误、跨会话过滤、回放越界或空文本 |
| METHOD_NOT_FOUND | 未公开的方法，客户端不能直接调用模型工具 |
| AUTH_REQUIRED、AUTH_FAILED、ALREADY_AUTHENTICATED | 先认证。失败关闭连接，重复认证不创建新会话 |
| DUPLICATE_ID | 活动请求重名，id 为 null，连接以 1008 关闭 |
| REQUEST_LIMIT、SUBSCRIPTION_LIMIT | 超出本连接可并发的请求或订阅数量 |
| TURN_ACTIVE | 已有模型回合，等待其终态或主动取消 |
| CANCELLED | 原请求被中断，只清理对应操作的进行中状态 |
| MESSAGE_LIMIT、OUTPUT_LIMIT | 单帧过大，缩小输入或按页读事件，出站拥塞时可能先关连接 |
| CONNECTION_CLOSED | 连接已不可用，本地待处理项全部拒绝 |
| INTERNAL_ERROR | 模型、资源、压缩或内核失败，结合最近的 failed 事件诊断 |
| 其他系统错误码 | 本地文件或操作系统错误，例如 ENOENT。不要据此自动重放请求 |

认证失败和重复请求关闭码为 1008，拥塞为 1013，服务停止通常为 1001。传输层也可能直接拒收超大帧。参见 [断线处理](../client/recovery.md)。
