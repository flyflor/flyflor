import { readFile, writeFile, stat, readdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { format, resolveConfig } from 'prettier';
import Ajv from 'ajv';
import { entries, schema, printType, publicTypes } from './schema';
import { domains, meanings, sample, order, rpc, ids, startupExample } from './reference';
import { methods, type Method } from '../src/socket/contract';
import { release, protocol } from '../src/version';
import type { TSchema } from '@sinclair/typebox';

const fence = '\x60\x60\x60';
const code = (value: unknown) => fence + 'json\n' + JSON.stringify(value, null, 2) + '\n' + fence;
const literal = (value: string) => '\x60' + value + '\x60';
const purpose: Record<string, string> = { started: '开始', finished: '完成', failed: '失败', cancelled: '取消' };
const notes: Record<string, string> = {
    token: '启动描述中的 64 位小写十六进制凭据，仅用于认证',
    session: '本连接 UUID，过滤时只能使用当前值',
    authenticated: '固定为 true',
    instance: '进程实例 UUID，与事件 id 组合去重',
    text: '用户消息或最终回复，输入不允许全空白',
    images: '本机文件路径，相对于 Agent 当前目录',
    agent: 'Agent UUID',
    cwd: '工作目录',
    turn: '完整回合 UUID',
    usage: '包含主子任务及摘要调用的总用量',
    calls: '生成调用次数',
    unknown: '未返回用量的次数',
    input: '已知输入 token 总数',
    output: '已知输出 token 总数',
    cancelled: '是否接受取消',
    reset: '固定为 true',
    messages: '已提交的公开消息，按先后排列',
    role: '消息作者',
    content: '脱敏文本',
    id: '供应商模型标识',
    displayName:
        '供应商公开名称，优先 display_name 再取 name。忽略空白、超长、含控制字符或命中脱敏规则的名称。调用使用 id',
    declared: '显式配置覆盖前的供应商值。仅列出被覆盖的字段，null 表示供应商未声明',
    source: '元数据来源',
    protocol: '供应商协议，未知时可为 null',
    models: '供应商目录项',
    fetchedAt: 'ISO 8601 采集时间',
    streaming: '是否支持流式，null 表示未知',
    modalities: '可输入的模态',
    outputModalities: '可输出的模态',
    contextWindow: '上下文窗口，单位 token',
    maxInputTokens: '输入上限，单位 token',
    maxOutputTokens: '输出上限，单位 token',
    filter: '条件之间取交集，列表内取并集',
    prefix: '事件名的区分大小写前缀',
    names: '精确名称列表',
    levels: '选中的事件级别',
    layers: '默认仅 business',
    span: '只匹配该操作，不自动包含子节点',
    subscription: '本连接上的订阅 UUID',
    until: '固定的包含式上界',
    since: '排他起点，默认 0',
    earliest: '环内最早可用的全局序号',
    cursor: '扫描进度，下一页传入 since',
    events: '按 id 升序的 KernelEvent 数组',
    limit: '每页最多条数，默认 256',
    gap: '可能发生淘汰',
    hasMore: '同一上界下仍有下一页',
    removed: '本次是否删除了订阅',
};
function rows(value: TSchema, path = ''): string[] {
    const result: string[] = [];
    for (const [name, field] of Object.entries(value.properties ?? {}) as [string, TSchema][]) {
        const label = path + name;
        const type =
            field.type === 'object'
                ? 'object'
                : field.type === 'array'
                  ? field.items.type === 'object'
                      ? 'object[]'
                      : printType(field.items) + '[]'
                  : printType(field);
        const bounds = ['minimum', 'maximum', 'minLength', 'maxLength', 'minItems', 'maxItems']
            .filter((k) => field[k] !== undefined)
            .map((k) => k + ' ' + field[k])
            .join('，');
        if (!notes[name]) throw new Error('Missing method field ' + name);
        result.push(
            '| ' +
                literal(label) +
                ' | ' +
                literal(type.replaceAll('|', '\\|')) +
                ' | ' +
                (value.required?.includes(name) ? '是' : '否') +
                ' | ' +
                notes[name] +
                (bounds ? '。' + bounds : '') +
                ' |',
        );
        if (field.type === 'object') result.push(...rows(field, label + '.'));
        if (field.type === 'array' && field.items.type === 'object') result.push(...rows(field.items, label + '[].'));
    }
    return result;
}
function table(value: TSchema) {
    const fields = rows(value);
    return fields.length
        ? ['| 字段 | 类型 | 必填 | 语义与限制 |', '|---|---|---|---|', ...fields].join('\n')
        : '空对象，可省略 params。';
}
export class Documentation {
    private readonly validate: Ajv;
    private readonly write: boolean;
    public constructor(write: boolean) {
        this.write = write;
        this.validate = new Ajv({ strict: false, validateFormats: false, inlineRefs: false });
        this.validate.addSchema(schema, 'flyflor');
    }
    private check(key: string, value: unknown) {
        const validator = this.validate.getSchema('flyflor#/definitions/' + key);
        if (!validator || !validator(value))
            throw new Error(
                'Invalid ' +
                    key +
                    ' example ' +
                    JSON.stringify(value) +
                    ' ' +
                    JSON.stringify(validator?.errors?.slice(-3)),
            );
    }
    private async output(file: string, text: string) {
        const path = join('docs', file);
        const expected = text.trim() + '\n';
        if (this.write) await writeFile(path, expected);
        else if ((await readFile(path, 'utf8')) !== expected) throw new Error(path + ' is stale. Run bun run generate');
    }
    public async run() {
        if (!Number.isSafeInteger(protocol) || protocol <= 0 || !/^\d+\.\d+\.\d+([-+].+)?$/.test(release))
            throw new Error('Invalid package version');
        const options = await resolveConfig('docs/protocol/types.ts');
        await this.output('protocol/types.ts', await format(publicTypes(), { ...options, parser: 'typescript' }));
        await this.output('protocol/schema.json', JSON.stringify(schema, null, 2));
        this.check('Startup', startupExample);
        const example = sample(
            entries.find((e) => e.name === 'agent.text.delta')!,
            37,
        );
        const event = { type: 'event', id: 'r1', event: example },
            notify = { type: 'notify', subscription: ids.subscription, event: example };
        this.check('Event', event);
        this.check('Notify', notify);
        await this.output(
            'protocol/version.md',
            [
                '# 版本与握手',
                '此文档对应 Flyflor ' +
                    release +
                    '，协议 v' +
                    protocol +
                    '。完整版本取自 package.json 的 version。主版本决定启动描述 protocol 与每条事件的 version，均为整数。补丁和预发布标识不改变线上的主版本。开发期间保持同一主版本，字段仍可能随迭代调整，请同步更新示例、类型和 Schema。',
                '启动描述是服务标准输出的第一行。凭据仅供本机连接，以下十六进制值是占位示例。',
                code(startupExample),
                '不支持此主版本时停止连接。实例 UUID 改变时开启新的去重空间，不沿用旧游标。忽略可以安全跳过的新字段或事件，未知终态按未完成处理。',
                '参见 [消息](message.md) 与 [接入](../client/connection.md)。',
            ].join('\n\n'),
        );
        await this.output(
            'protocol/message.md',
            [
                '# 消息与关联',
                '每个 WebSocket 帧承载一个 JSON 对象。request 包含非空 id、method 与可选 params 和 trace。id 在同一连接活动期间唯一。trace 为 turn、span 和可选 parent，均是小写 UUID v4。客户端 span 作为服务端请求操作的外部父节点，客户端自行维护它和上级 parent 的关系。',
                '每个可送达的请求有且只有一个 result 或 error。result.result 的类型由请求 method 决定。error.error 提供 code 和 message，无法关联时 id 为 null。断连时未收到响应的操作状态未知。',
                '请求内 event.id 是请求字符串，event.event.id 是全局数字序号。notify.subscription 标识订阅。下面两帧只渲染一次。',
                code(event),
                code(notify),
                '[方法及成功、失败样例](method.md) · [错误](error.md) · [限制](limits.md) · [类型](types.ts) · [Schema](schema.json)',
            ].join('\n\n'),
        );
        const doc = [
            '# RPC 参考 · v' + protocol,
            '除 authenticate 外均需在本连接完成认证。每个方法可返回 [通用协议错误](error.md)。仅 chat.start 和 chat.reset 产生请求内业务事件。其他方法只发终态，其诊断过程可由独立订阅观察。chat.cancel 只取消模型回合。断开连接会撤销订阅并中断活动操作，已完成的系统效果保留。',
            '每节依次提供参数、result 字段和三帧示例。空对象方法可省略 params。示例中的失败帧是同一请求的另一种结局。字段上限与语义还见 [限制](limits.md)。',
        ];
        for (const method of Object.keys(methods) as Method[]) {
            const [title, params, result, error, description] = rpc[method];
            const input = { type: 'request', id: 'r1', method, params },
                output = { type: 'result', id: 'r1', result },
                failure = {
                    type: 'error',
                    id: 'r1',
                    error: {
                        code: error,
                        message:
                            (
                                {
                                    AUTH_FAILED: 'Invalid credential',
                                    TURN_ACTIVE: 'A turn is already active',
                                    OUTPUT_LIMIT: 'Response exceeds one MiB',
                                    INVALID_PARAMS: 'Invalid parameters for ' + method,
                                    SUBSCRIPTION_LIMIT: 'Too many subscriptions',
                                } as Record<string, string>
                            )[error] ?? 'Model metadata is unavailable',
                    },
                };
            this.check('request.' + method, input);
            this.check('response.' + method, output);
            this.check('Failure', failure);
            doc.push(
                '## ' + method + ' · ' + title,
                description,
                '### 参数',
                table(methods[method][0]),
                '### 返回值',
                table(methods[method][1]),
                '### 请求与两种终态',
                code(input),
                code(output),
                code(failure),
            );
        }
        await this.output('protocol/method.md', doc.join('\n\n'));
        const pages = new Map<string, string[]>();
        for (const [domain, [title, display]] of Object.entries(domains)) {
            pages.set(domain, [
                '# ' + title + ' · ' + domain + ' · v' + protocol,
                display,
                '所有样例均为独立消息片段。公共字段见 [事件信封](overview.md)。通过 request 和 turn 定位请求与回合，按 agent、span 与 parent 重建并行关系。先按实例和 id 去重。父节点和前置事件可能因过滤、晚订阅或容量限制缺失，标为未知并尝试有界回放。失败和取消终止当前操作，不能据此推断兄弟任务停止。预览和脱敏文本仅供展示，不能当作完整原文执行。',
            ]);
        }
        for (const [index, entry] of entries.entries()) {
            const domain = entry.name.split('.')[0]!;
            const page = pages.get(domain);
            if (!page) throw new Error('Missing domain ' + domain);
            const value = sample(entry, index + 1);
            this.check('KernelEvent', value);
            const fields = Object.keys(entry.fields).map((key) => {
                if (!meanings[key]) throw new Error('Missing event field ' + key);
                const scalar = entry.fields[key]!;
                const kind = printType(entry.schema.properties[key]).replaceAll('|', '\\|');
                return (
                    '| ' +
                    literal(key) +
                    ' | ' +
                    literal(kind) +
                    ' | 是 | ' +
                    meanings[key] +
                    (scalar === 'n' ? '，非负整数' : scalar === 's' ? '，最多 8192 个代码单元' : '') +
                    ' |'
                );
            });
            const state = entry.action ? purpose[entry.name.split('.').at(-1)!] : '状态或增量';
            page.push(
                '## ' + entry.name,
                entry.layer + ' · v' + protocol + ' · ' + state + ' · ' + entry.purpose + '。' + order(entry),
                fields.length
                    ? ['| data 字段 | 类型 | 必填 | 语义与单位 |', '|---|---|---|---|', ...fields].join('\n')
                    : 'data 为空对象。',
                code(value),
            );
        }
        for (const [domain, page] of pages) {
            if (page.length <= 3) throw new Error('Empty domain ' + domain);
            await this.output('event/' + domain + '.md', page.join('\n\n'));
        }
        await this.resources();
        const sources = [
            'README.md',
            'ARCHITECTURE.md',
            ...Array.from(new Bun.Glob('docs/**/*.md').scanSync('.'), (file) => file.replaceAll('\\', '/')),
        ];
        for (const file of sources) {
            const content = await readFile(file, 'utf8');
            for (const [, link] of content.replace(/\x60{3}[\s\S]*?\x60{3}/g, '').matchAll(/\[[^\]]*\]\(([^)]+)\)/g)) {
                if (!link || /^[a-z]+:/.test(link)) continue;
                const target = resolve(dirname(file), link.split('#')[0]!);
                if (
                    !(await stat(target).then(
                        () => true,
                        () => false,
                    ))
                )
                    throw new Error('Broken link in ' + file + ' to ' + link);
            }
            if (file.startsWith('docs/')) {
                for (const [, body] of content.matchAll(/\x60{3}json\r?\n([\s\S]*?)\r?\n\x60{3}/g)) {
                    const data = JSON.parse(body!);
                    const key = data.name
                        ? 'KernelEvent'
                        : data.protocol
                          ? 'Startup'
                          : (
                                {
                                    request: 'Request',
                                    result: 'Result',
                                    error: 'Failure',
                                    event: 'Event',
                                    notify: 'Notify',
                                } as Record<string, string>
                            )[data.type];
                    this.check(key!, data);
                }
            }
        }
        for (const directory of ['docs', 'docs/protocol', 'docs/client', 'docs/event', 'src', 'prompts', 'example'])
            await this.directory(directory);
        console.log(
            'Flyflor ' +
                release +
                ' · protocol ' +
                protocol +
                ' · ' +
                entries.length +
                ' events · ' +
                Object.keys(methods).length +
                ' methods',
        );
    }
    private async resources() {
        const lists = JSON.parse(await readFile('package.json', 'utf8')) as { scripts: { test: string } };
        const files = new Bun.Glob('{src,example}/**/test.ts');
        const tests = Array.from(files.scanSync('.'), (file) => './' + file.replaceAll('\\', '/')).sort();
        const declared = lists.scripts.test.split(/\s+/).slice(2).sort();
        if (!tests.length || tests.join(' ') !== declared.join(' '))
            throw new Error('The test script and test files disagree');
        for (const file of new Bun.Glob('prompts/**/*.md').scanSync('.')) {
            const raw = (await readFile(file, 'utf8')).replaceAll('\r\n', '\n').trim();
            const pairs = raw.split(/\n\s*\n/);
            if (
                !pairs.every((pair) => {
                    const match = pair.match(/^([\s\S]*?)\s*<!--([\s\S]*?)-->$/);
                    return (
                        match &&
                        /[a-z]/i.test(match[1]!) &&
                        !/[\u4e00-\u9fff]/.test(match[1]!) &&
                        /[\u4e00-\u9fff]/.test(match[2]!)
                    );
                })
            )
                throw new Error('Expected English with a Chinese comment for each paragraph in ' + file);
        }
        const tools = new Ajv({ strict: false });
        for (const name of ['exec', 'cluster']) {
            const raw = await readFile('prompts/tool/' + name + '.jsonc', 'utf8');
            const item = Bun.JSONC.parse(raw) as { name: string; description: string; input: object };
            if (
                item?.name !== name ||
                !item.description ||
                /[\u4e00-\u9fff]/.test(item.description) ||
                !raw.match(/\/\/.*[\u4e00-\u9fff]/)
            )
                throw new Error('Invalid translated tool resource ' + name);
            const validate = tools.compile(item.input);
            const examples =
                name === 'exec'
                    ? [{ command: 'pwd' }, { cwd: '.' }, { command: 'pwd', cwd: '.' }]
                    : [{ tasks: ['test'] }];
            if (!examples.every((input) => validate(input)) || validate({}) || validate({ extra: true }))
                throw new Error('Incorrect tool schema ' + name);
            if (name === 'cluster') {
                const docs = await readFile('docs/decision.md', 'utf8');
                const sample = docs.match(/\x60{3}jsonc\r?\n([\s\S]*?)\r?\n\x60{3}/);
                if (!sample || !validate(Bun.JSONC.parse(sample[1]!))) throw new Error('Invalid decision example');
            }
        }
        for (const file of [
            'example/client.ts',
            'example/connection.ts',
            'example/launcher.ts',
            ...new Bun.Glob('example/web/*.{ts,vue}').scanSync('.'),
        ]) {
            if (file.endsWith('test.ts')) continue;
            if (/\bfrom\s*['"][^'"]*\/src\//.test(await readFile(file, 'utf8')))
                throw new Error('Client imported kernel implementation in ' + file);
        }
    }
    private async directory(path: string) {
        const paths = await readdir(path, { withFileTypes: true });
        if (!paths.some((item) => item.name === 'index.ts')) throw new Error('Missing index.ts in ' + path);
        for (const item of paths) {
            if (!/^[a-z]+(?:\.[a-z]+)?$/.test(item.name))
                throw new Error('Invalid project name ' + join(path, item.name));
            if (item.isDirectory()) await this.directory(join(path, item.name));
        }
    }
}
if (import.meta.main) await new Documentation(process.argv.includes('--write')).run();
