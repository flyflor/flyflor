import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import Ajv from 'ajv';
import { Client, launch, type Node } from './client';
import { Mock } from './mock';
import { version, protocol, type Message, type KernelEvent } from '../docs/protocol/types';

class Acceptance {
    public constructor() {}
    public async run() {
        const binary = process.argv.includes('--binary');
        const local = process.argv.includes('--local');
        const command = binary
            ? [resolve(process.platform === 'win32' ? 'app.exe' : 'app')]
            : [process.execPath, resolve('app.ts')];
        const validator = new Ajv({ strict: false, inlineRefs: false });
        validator.addSchema(await Bun.file('docs/protocol/schema.json').json(), 'wire');
        const check = validator.getSchema('wire')!;
        const mock = await Mock.create();
        let client: Client | undefined;
        try {
            if (!binary) await Bun.write(resolve(mock.cwd, 'tsconfig.json'), Bun.file('tsconfig.json'));
            if (local) await mock.local();
            mock.handler = (input) => mock.scenario(input);
            const frames: Message[] = [];
            const running = Promise.withResolvers<void>();
            const cancellation = { turn: crypto.randomUUID(), span: crypto.randomUUID() };
            client = await launch(command, {
                cwd: mock.cwd,
                root: mock.root,
                frame: (message) => frames.push(message),
                render: (event) => {
                    if (
                        event.turn === cancellation.turn &&
                        event.name === 'exec.output' &&
                        event.data.stream === 'stdout'
                    )
                        running.resolve();
                },
            });
            const session = await client.session;
            assert.ok(session);
            assert.equal(protocol, Number(version.split('.')[0]));
            const filter = { layers: ['business', 'diagnostic'] as ('business' | 'diagnostic')[] };
            const subscription = await client.subscribe(filter, 0, 128);
            this.pass('startup, authentication and subscription');
            const result = await client.call('chat.start', { text: 'run' });
            assert.equal(result.text, '执行完成');
            assert.ok(result.cwd.endsWith('part'));
            assert.ok(mock.calls[0]!.messages[0]!.content.includes('ROOT_GUIDE'));
            assert.ok(mock.calls[1]!.messages[0]!.content.includes('PART_GUIDE'));
            assert.deepEqual(
                mock.calls[0]!.tools?.map((t) => t.function.name),
                ['exec', 'cluster'],
            );
            assert.equal(mock.calls.filter((call) => call.tools?.length === 1).length, 6);
            this.pass('external prompts, directory change and child tool scope');
            await client.call('chat.history', {});
            const events = client.timeline.ordered().filter((e) => e.turn === result.turn);
            const responseIndex = frames.findIndex(
                (frame) =>
                    frame.type === 'result' &&
                    typeof frame.result === 'object' &&
                    frame.result !== null &&
                    'turn' in frame.result &&
                    frame.result.turn === result.turn,
            );
            const notificationIndex = frames.findIndex(
                (frame) =>
                    frame.type === 'notify' &&
                    frame.event.turn === result.turn &&
                    frame.event.name === 'socket.request.finished',
            );
            assert.ok(responseIndex >= 0 && notificationIndex > responseIndex);
            const outputs = events.filter((event) => event.name === 'exec.output');
            assert.ok(outputs.some((e) => e.data.stream === 'stderr' && e.data.text.includes('warn')));
            assert.ok(events.some((event) => event.name === 'exec.run.finished' && event.data.exitCode === 7));
            const children = events.filter((e) => e.name === 'agent.child.started');
            assert.equal(new Set(children.map((e) => e.agent)).size, 3);
            const flatten = (node: Node): Node[] => [node, ...node.children.flatMap(flatten)];
            const nodes = client.timeline.tree(result.turn).flatMap(flatten);
            const batch = nodes.find((n) => n.events[0]?.name === 'cluster.run.started');
            assert.equal(batch?.children.filter((n) => n.events[0]?.name === 'agent.child.started').length, 3);
            this.pass('exec streams, nonzero exit and parallel timeline');
            const seen = frames.filter((frame) => frame.type === 'event').map((m) => m.event);
            const notices = frames.filter((frame) => frame.type === 'notify').map((m) => m.event);
            for (const item of seen)
                assert.deepEqual(
                    item,
                    notices.find((e) => e.id === item.id),
                );
            assert.ok(seen.length > 8);
            assert.equal(new Set(events.map((e) => e.id)).size, events.length);
            const until = events.at(-1)!.id;
            const replay = await client.replay(subscription.until, until, { ...filter, turn: result.turn }, 7);
            assert.deepEqual(replay.events, events);
            assert.equal(client.timeline.gap, false);
            this.assertTree(events);
            this.pass('identical request, notification and paginated replay events');
            assert.equal((await client.call('chat.history', {})).messages.at(-1)?.content, '执行完成');
            await client.call('chat.reset', {});
            assert.equal((await client.call('chat.history', {})).messages.length, 0);
            await assert.rejects(client.call('chat.start', { text: 'badstream' }));
            assert.equal((await client.call('chat.history', {})).messages.length, 0);
            this.pass('reset and truncated model stream rollback');
            const pending = client.call('chat.start', { text: 'cancel' }, cancellation);
            await Promise.race([
                running.promise,
                pending.then(() => {
                    throw new Error('Command completed before cancellation');
                }),
            ]);
            assert.equal((await client.call('chat.cancel', {})).cancelled, true);
            await assert.rejects(pending, (error: { code: string }) => error.code === 'CANCELLED');
            const cancelled = client.timeline.ordered().filter((event) => event.turn === cancellation.turn);
            assert.equal(cancelled.filter((event) => event.name === 'exec.run.cancelled').length, 1);
            assert.equal(cancelled.filter((event) => event.name === 'agent.turn.cancelled').length, 1);
            this.pass('command cancellation and terminal error');
            const reply = await client.call('chat.start', { text: 'local' });
            const inference = client.timeline.ordered().filter((e) => e.turn === reply.turn);
            if (local) {
                assert.ok(
                    inference.some((e) => e.name === 'decision.result' && e.data.probabilities.length === 2),
                    'Missing offline inference',
                );
                this.pass('CPU inference using local weights');
            } else {
                assert.ok(inference.some((e) => e.name === 'decision.infer.failed'));
                this.pass('unavailable local model returns an explicit failure');
            }
            assert.equal(
                (await client.call('events.unsubscribe', { subscription: subscription.subscription })).removed,
                true,
            );
            for (const frame of frames) {
                if (!check(frame))
                    throw new Error('Schema mismatch ' + frame.type + ' ' + JSON.stringify(check.errors?.slice(0, 3)));
            }
            assert.ok(!JSON.stringify(frames).includes(mock.secret));
            assert.ok(!JSON.stringify(frames).includes('hidden-reasoning'));
            this.pass('real wire frames conform to public schema and omit secrets');
            const terminal = Bun.spawn(command, {
                cwd: mock.cwd,
                env: { ...process.env, FLYFLOR_PROJECT: mock.root },
                stdin: 'pipe',
                stdout: 'pipe',
                stderr: 'pipe',
            });
            terminal.stdin.write('run\n');
            terminal.stdin.end();
            const [exit, stdout, stderr] = await Promise.all([
                terminal.exited,
                new Response(terminal.stdout).text(),
                new Response(terminal.stderr).text(),
            ]);
            assert.equal(exit, 0, stderr);
            assert.ok(stdout.includes('执行完成'), stdout + stderr);
            this.pass('default terminal with caller working directory');
        } finally {
            await client?.dispose();
            await mock.dispose();
        }
        if (binary) {
            const client = Bun.spawn([process.execPath, resolve('example/client.ts'), command[0]!], {
                stdin: 'pipe',
                stdout: 'pipe',
                stderr: 'pipe',
            });
            client.stdin.write('/tree\n/exit\n');
            client.stdin.end();
            const [status, output, errors] = await Promise.all([
                client.exited,
                new Response(client.stdout).text(),
                new Response(client.stderr).text(),
            ]);
            assert.equal(status, 0, errors);
            assert.match(output, /session[.]open[.]started/);
            this.pass('standalone client consumes immediate piped input and exits');
        }
        console.log('All Flyflor checks passed.');
    }
    private assertTree(events: KernelEvent[]) {
        for (const event of events) {
            if (event.name.endsWith('.started')) {
                const end = events.filter(
                    (e) => e.span === event.span && /\.(finished|failed|cancelled)$/.test(e.name),
                );
                assert.equal(end.length, 1, event.name);
                assert.ok(end[0]!.id > event.id);
                if (event.parent)
                    assert.ok(
                        events.some((e) => e.span === event.parent && e.id < event.id),
                        event.name,
                    );
            }
        }
    }
    private pass(label: string) {
        console.log('PASS ' + label);
    }
}
if (import.meta.main) await new Acceptance().run();
