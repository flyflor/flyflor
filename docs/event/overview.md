# 事件信封

每条事件由同一个 EventCenter 创建，先脱敏再冻结。客户端只需要保存启动描述的 instance 和下列对象。协议常量和字段见 [公开类型](../protocol/types.ts)。精确版本见 [版本页](../protocol/version.md)。

| 字段 | 类型 | 必填 | 语义 |
|---|---|---|---|
| version | integer | 是 | 包的主版本，当前为 1 |
| id | integer | 是 | 当前实例从 1 单调递增的安全整数 |
| at | integer | 是 | Unix 毫秒，不用作排序键 |
| name | string | 是 | 域名和操作，按精确名称分派 data |
| level | string | 是 | trace、info、warn、error |
| layer | string | 是 | 默认 business，组件和传输细节为 diagnostic |
| scope | string | 是 | kernel 或 session，前者仅公开诊断 |
| session | UUID v4 | 会话事件必填 | 认证连接，不跨连接继承 |
| request | string | 否 | 发起操作的请求 id，1 到 128 个字符 |
| turn | UUID v4 | 否 | 一次 chat.start 及其主子操作 |
| agent | UUID v4 | 否 | 主体，子任务各自独立 |
| span | UUID v4 | 是 | 独立操作的关联键 |
| parent | UUID v4 | 否 | 直接父操作，可能为客户端提供的外部节点 |
| data | object | 是 | 下面各域逐事件列出，ms 为毫秒，bytes 为字节 |

## 如何还原执行

收到 started 创建节点，进度按相同 span 追加。finished、failed、cancelled 中恰有一个结束该操作。状态信号可独立出现。不同任务允许交错。某个子任务失败时仍可汇总其余结果。请求的最终结果由 result 或 error 决定。

先以实例和 id 去重，再排序和建树。过滤、晚订阅及缓存淘汰都可能让父节点不可见，先保留孤立节点，后到的父操作可以重新挂接。编号间隔还可能属于其他连接，只有 gap 明确提示历史可能缺失。启动阶段由容器缓冲，事件中心就绪后顺序接管。断线之后的释放事件只能由本地观察者或仍存活的授权连接按范围观察。

所有文本均按不可信纯文本渲染。不得执行控制序列或注入 HTML。命令、目录、摘要和结果预览仍可能包含业务隐私。不要持久化启动令牌、环境、原始提示、图片或内部推理。切勿使用截断字段还原命令或自行重试。项目规则与提示事件只返回路径、大小及摘要等元数据。

## 事件目录

- [内核](kernel.md) · [容器](container.md) · [配置](config.md) · [资源](resource.md) · [提示](prompt.md)
- [环境](environment.md) · [项目](project.md) · [会话](session.md) · [回合与子任务](agent.md) · [模型](model.md)
- [工具](tool.md) · [命令](exec.md) · [并行](cluster.md) · [本地判断](decision.md) · [压缩](context.md)
- [连接](socket.md) · [订阅](subscription.md) · [客户端时间线](../client/timeline.md)
