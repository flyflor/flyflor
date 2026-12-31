# 版本与握手

此文档对应 Flyflor 1.0.0-dev.0，协议 v1。完整版本取自 package.json 的 version。主版本决定启动描述 protocol 与每条事件的 version，均为整数。补丁和预发布标识不改变线上的主版本。开发期间保持同一主版本，字段仍可能随迭代调整，请同步更新示例、类型和 Schema。

启动描述是服务标准输出的第一行。凭据仅供本机连接，以下十六进制值是占位示例。

```json
{
  "protocol": 1,
  "version": "1.0.0-dev.0",
  "url": "ws://127.0.0.1:51234/socket",
  "token": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  "instance": "10000000-0000-4000-8000-000000000001"
}
```

不支持此主版本时停止连接。实例 UUID 改变时开启新的去重空间，不沿用旧游标。忽略可以安全跳过的新字段或事件，未知终态按未完成处理。

参见 [消息](message.md) 与 [接入](../client/connection.md)。
