import { mkdtemp, cp, writeFile, mkdir, rm, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';

export interface InputMessage {
    role: string;
    content: string;
    tool_call_id?: string;
}
export interface Input {
    messages: InputMessage[];
    tools?: { function: { name: string; description: string } }[];
    model: string;
}
export type Handler = (input: Input) => Response | Promise<Response>;
export class Mock {
    public readonly root: string;
    public readonly cwd: string;
    public readonly server: Bun.Server<undefined>;
    public readonly calls: Input[];
    public handler: Handler;
    public readonly secret: string;
    public constructor(root: string) {
        this.root = root;
        this.cwd = join(root, 'work');
        this.calls = [];
        this.secret = 'synthetic-' + crypto.randomUUID();
        this.handler = () => this.answer('Ready');
        this.server = Bun.serve({
            hostname: '127.0.0.1',
            port: 0,
            idleTimeout: 0,
            fetch: async (request) => {
                if (request.method === 'GET' && new URL(request.url).pathname === '/v1/models/compact')
                    return Response.json({
                        id: 'compact',
                        object: 'model',
                        context_length: 3000,
                        max_output_tokens: 256,
                        input_modalities: ['text'],
                    });
                if (request.method === 'GET')
                    return Response.json({
                        id: 'fixture',
                        object: 'model',
                        context_length: 32000,
                        max_output_tokens: 4096,
                        input_modalities: ['text', 'image'],
                    });
                const input = (await request.json()) as Input;
                this.calls.push(input);
                return this.handler(input);
            },
        });
    }
    public static async create() {
        const root = await mkdtemp(join(tmpdir(), 'flyflor-check-'));
        const mock = new Mock(root);
        try {
            await mkdir(join(mock.cwd, 'part'), { recursive: true });
            await mkdir(join(mock.cwd, '.git'));
            await cp(resolve('prompts'), join(root, 'prompts'), { recursive: true });
            await writeFile(join(mock.cwd, 'AGENTS.md'), 'ROOT_GUIDE');
            await writeFile(join(mock.cwd, 'part', 'cluade.MD'), 'PART_GUIDE');
            await mock.configure();
            return mock;
        } catch (error) {
            await mock.dispose();
            throw error;
        }
    }
    public async configure(settings: Record<string, unknown> = {}) {
        const model = {
            id: 'fixture',
            protocol: 'openai',
            baseUrl: 'http://127.0.0.1:' + this.server.port + '/v1',
            apiKey: this.secret,
        };
        await writeFile(join(this.root, 'config.jsonc'), JSON.stringify({ model, ...settings }), { mode: 0o600 });
    }
    public async local() {
        const config = Bun.JSONC.parse(await readFile('example/config.jsonc', 'utf8')) as {
            decision: { model: string };
        };
        await cp('runtime', join(this.root, 'runtime'), { recursive: true });
        await cp(join('models', config.decision.model), join(this.root, 'models', config.decision.model), {
            recursive: true,
        });
        await this.configure({ decision: config.decision });
    }
    public async dispose() {
        await this.server.stop(true);
        await rm(this.root, { force: true, recursive: true });
    }
    public answer(text: string, stop = 'stop') {
        return Response.json({
            choices: [{ message: { content: text }, finish_reason: stop }],
            usage: { prompt_tokens: 60, completion_tokens: 3 },
        });
    }
    public streamPending() {
        return new Response(
            new ReadableStream({
                start(controller) {
                    const first = JSON.stringify({
                        choices: [{ delta: { content: '正在等待取消…' }, finish_reason: null }],
                    });
                    controller.enqueue(new TextEncoder().encode('data: ' + first + '\n\n'));
                },
            }),
            { headers: { 'content-type': 'text/event-stream' } },
        );
    }
    public stream(tokens: string[], finish = true) {
        const data = tokens.map((content) => ({
            choices: [{ delta: { content, reasoning_content: 'hidden-reasoning' }, finish_reason: null }],
        }));
        const frames: unknown[] = [...data];
        if (finish)
            frames.push({
                choices: [{ delta: {}, finish_reason: 'stop' }],
                usage: { prompt_tokens: 58, completion_tokens: 4 },
            });
        return new Response(
            frames.map((frame) => 'data: ' + JSON.stringify(frame) + '\n\n').join('') +
                (finish ? 'data: [DONE]\n\n' : ''),
            { headers: { 'content-type': 'text/event-stream' } },
        );
    }
    public tool(name: string, args: unknown, id = 'test', stop = 'tool_calls') {
        return Response.json({
            choices: [
                {
                    message: {
                        content: null,
                        tool_calls: [
                            {
                                id,
                                type: 'function',
                                function: { name, arguments: typeof args === 'string' ? args : JSON.stringify(args) },
                            },
                        ],
                    },
                    finish_reason: stop,
                },
            ],
            usage: { prompt_tokens: 50, completion_tokens: 4 },
        });
    }
    public scenario(input: Input): Response {
        const { messages } = input;
        const last = messages.at(-1)!;
        const tools = input.tools?.map((t) => t.function.name).join(',');
        const first = messages.find((m) => m.role === 'user')?.content;
        if (tools === 'exec') {
            if (last.role === 'tool') return this.answer('Child ' + first + ' complete');
            return this.tool('exec', { command: process.platform === 'win32' ? 'cd' : 'pwd' }, 'child');
        }
        if (last.role === 'user') {
            if (last.content === 'local')
                return this.tool(
                    'cluster',
                    {
                        decisions: [
                            {
                                type: 'choice',
                                state: 'Fix a typo in the manual.',
                                question: 'Which file?',
                                options: ['README.md', 'main.cpp'],
                            },
                        ],
                    },
                    'local',
                );
            if (last.content === 'badstream') return this.stream(['partial'], false);
            if (last.content === 'cancel')
                return this.tool(
                    'exec',
                    {
                        command:
                            process.platform === 'win32'
                                ? 'echo running & ping -t 127.0.0.1'
                                : 'printf "running\\n"; cat </dev/zero >/dev/null',
                    },
                    'cancel',
                );
            return this.tool('exec', { cwd: 'part' }, 'change');
        }
        if (last.tool_call_id === 'change')
            return this.tool(
                'exec',
                {
                    command:
                        process.platform === 'win32'
                            ? 'echo hello & echo warn 1>&2 & exit /b 7'
                            : 'printf "hello\\n"; printf "warn\\n" >&2; exit 7',
                },
                'command',
            );
        if (last.tool_call_id === 'command')
            return this.tool('cluster', { tasks: ['alpha', 'beta', 'gamma'] }, 'children');
        return this.stream(['执行', '完成']);
    }
}
