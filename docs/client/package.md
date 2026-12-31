# 安装独立客户端

这个 ZIP 提供 Vue 3 客户端、回环 Web 网关、命令行示例、协议类型、Schema、中文文档、测试和冻结依赖。仅开发页面时无需内核。对话和集成测试需要相同版本、匹配本机平台的内核发行包。服务端部署脚本、模型、凭据和内核源码不在客户端 ZIP 中。

1. 解压客户端 ZIP 到空目录，安装 package.json 的 engines.bun 指定的 Bun。在解压目录运行以下命令。

```sh
bun install --frozen-lockfile
bun run typecheck
bun run frontend
```

2. 把匹配的内核发行包解压到同一目录。根目录应同时有 package.json、app 或 app.exe、prompts、config.jsonc 和 runtime。请使用新的空目录，避免覆盖已有安装与私人配置。客户端不会自动安装内核。
3. 运行 `bun run test` 检查协议版本、回放顺序、分支压缩、命令、排队与取消。测试使用临时工作区与本机模拟供应商。再运行 `bun run demo`，按启动提示打开浏览器，使用私有文件 `~/.flyflor/.config/access` 中的密码。首次体验建议发送「并行压缩测试」或「并行进度测试」，核对[面板与预期结果](web.md)。
4. 关闭演示后，配置真实模型并运行 `bun run web`。本机发行配置默认按名称只读访问 CC Switch 的 deepseek 记录。有可信的 dsh 配置时，可将 model.switch 替换为 model.dsh，值填写引用名。网关密码、内核令牌和模型凭据互相独立。真实模型能以启动用户的权限运行系统命令，请只在可信工作目录使用，不要公开转发本机服务。
5. 命令行示例通过 `bun run client` 启动，输入 `/tree`、`/stop` 或 `/exit`。每个对话拥有独立连接。断线取消活动回合，已经执行的命令效果仍保留。

[最短接入](quickstart.md) · [事件时间线](timeline.md) · [连接实现](../../example/connection.ts) · [公开协议](../protocol/types.ts)
