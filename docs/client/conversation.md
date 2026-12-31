# 会话与取消

## 模型信息

建立连接后调用 `model.describe`。在输入框展示 `displayName ?? id`。模型的调用标识始终是 `id`。可选名称来自供应商的 `display_name` 或 `name`，经过长度和脱敏检查，禁止从标识推测规格。

```ts
const info = await client.call('model.describe', {})
const label = info.displayName ?? info.id
const configured = Object.hasOwn(info.declared ?? {}, 'maxOutputTokens')
const output = info.maxOutputTokens
const providerOutput = configured ? info.declared?.maxOutputTokens : output
const imagesAllowed = info.modalities?.includes('image')
```

顶层能力是合并配置后的值。仅当某项被显式配置时才会出现在 `declared`，即使数值相同也会记录。该项为 null 表示供应商未声明。检查字段是否存在，避免用空值合并把配置误当成供应商数据。输入图片以顶层 modalities 为准。打开模型面板时可再次读取以反映配置变化。诊断层的 [model.describe.finished](../event/model.md) 同步提供显示名与覆盖字段名。完整请求和响应见 [RPC 参考](../protocol/method.md)。

## 提交与停止

会话随已认证的连接存在。一个连接同一时间只接受一个 chat.start，模型、工作目录、历史和取消均按连接隔离。每轮重新读取配置、提示词和项目规则。模型身份变化时从空上下文开始。主子任务的工作目录互不影响，主任务显式切换的目录保留到下一轮，chat.reset 恢复启动目录。会话创建、项目发现和重置均使用真实路径。Windows 的短目录名会展开，客户端应以 chat.history 返回的 cwd 更新目录显示。

```ts
const trace = { turn: crypto.randomUUID(), span: crypto.randomUUID() }
const running = client.call('chat.start', { text: '检查清单', images: ['sample.png'] }, trace)
cancelButton.onclick = () => void client.call('chat.cancel', {})
try {
  const { text, usage, cwd } = await running
  finishReply(trace.turn, text, usage, cwd)
} catch (error) {
  markIncomplete(trace.turn, error)
}
```

images 只是本机输入附件，读取 PNG、JPEG、GIF 或 WebP。它们受模型输入能力和 [消息容量](../protocol/limits.md) 约束。取消请求的结果只表示是否接受。必须继续等待原请求的终态。取消或模型断流时未提交的消息不会写入会话，已执行命令的外部影响不回滚。

chat.history 提供已提交的公开文本视图，隐藏工具交换与内部压缩摘要，已经压缩的对话可能不再出现，不用于重建完整时间线。chat.reset 在回合中拒绝。需要跨连接展示的内容由客户端自行脱敏、存储和清理。
