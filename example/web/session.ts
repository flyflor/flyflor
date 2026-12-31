import { computed, markRaw, reactive, shallowReactive } from 'vue';
import { track, settle, type Batch, type Member } from './workspace';
import { contextReport, measure, type Reading } from './context';
import { Client } from '../connection';
import { ViewBuffer, type Page } from './buffer';
import { protocol, type KernelEvent, type Outputs } from '../../docs/protocol/types';

export type Panel =
    | 'project'
    | 'model'
    | 'permissions'
    | 'tools'
    | 'settings'
    | 'search'
    | 'image'
    | 'context'
    | 'reset'
    | 'delete'
    | 'help'
    | 'rename';
export interface Turn extends Page {
    id: string;
    message: string;
    agent?: string;
    reading?: Reading;
    images: string[];
    response?: Outputs['chat.start'];
    error?: string;
}
type Status = 'connecting' | 'checking' | 'ready' | 'running' | 'cancelling' | 'resetting' | 'closed';
export type Session = ReturnType<typeof useSession>;
function inspect(signal: AbortSignal) {
    return fetch('/connect', { method: 'POST', headers: { 'X-Flyflor': 'web' }, signal });
}
export function useSession(request = inspect, connect = Client.connect) {
    const state = reactive({
        key: crypto.randomUUID(),
        status: 'connecting' as Status,
        title: '新对话',
        draft: '',
        cwd: '',
        demo: false,
        remote: false,
        configured: false,
        expired: false,
        images: [] as string[],
        turns: shallowReactive<Turn[]>([]),
        error: '',
        modelError: '',
        model: undefined as Outputs['model.describe'] | undefined,
        updated: Date.now(),
        gap: false,
        revision: 0,
        batch: undefined as Batch | undefined,
    });
    const busy = computed(() => state.status === 'running' || state.status === 'cancelling');
    const project = computed(() => state.cwd.split(/[\\/]/).filter(Boolean).at(-1) ?? (state.cwd || '工作区'));
    const last = computed(() => state.turns.at(-1));
    const workers = computed(() => state.batch?.workers ?? []);
    const context = computed(() => contextReport(state.turns));
    // Rendering the gauge must not rescan the entire timeline for each
    // token. A rejected turn cannot replace the last committed estimate.
    const gauge = computed(() => state.turns.findLast((t) => t.reading?.span && !t.error)?.reading?.estimate);
    let client: Client | undefined,
        disposed = false;
    const lifetime = new AbortController();
    let checking: AbortController | undefined;
    const buffer = new ViewBuffer(() => state.revision++);
    function receive(event: KernelEvent) {
        if (disposed || !event.turn) return;
        const target = state.turns.find((turn) => turn.id === event.turn);
        if (!target) return;
        if (event.name === 'agent.turn.started') target.agent = event.agent;
        if (target.agent && event.agent === target.agent) {
            const reading = measure(target.reading, event, 'main');
            if (reading !== target.reading) target.reading = reading;
        }
        const next = track(state.batch, event);
        if (next && next !== state.batch) state.batch = markRaw(next);
        buffer.push(target, markRaw(event));
        if (event.name === 'project.change.finished' && event.agent === target.agent) state.cwd = event.data.cwd;
    }
    async function inspectModel(signal = lifetime.signal) {
        const response = await request(signal);
        signal.throwIfAborted();
        if (response.status === 401) {
            state.expired = true;
            throw new Error('登录已过期。请在新标签页登录后回到这里重新连接。');
        }
        if (!response.ok) throw new Error('无法连接会话服务，请检查网络。');
        const info = (await response.json()) as {
            protocol: number;
            demo: boolean;
            remote: boolean;
            configured: boolean;
        };
        signal.throwIfAborted();
        if (
            info.protocol !== protocol ||
            typeof info.configured !== 'boolean' ||
            typeof info.remote !== 'boolean' ||
            typeof info.demo !== 'boolean'
        )
            throw new Error('内核协议不兼容，请刷新页面。');
        if (client && (state.demo !== info.demo || state.remote !== info.remote))
            throw new Error('工作区已更换，请新建对话。');
        state.demo = info.demo;
        state.remote = info.remote;
        state.configured = info.configured;
        if (!info.configured) state.modelError = '模型暂未连接，恢复后可继续发送。';
    }
    function disconnect(message: string) {
        lifetime.abort();
        buffer.flush();
        state.status = 'closed';
        state.batch = settle(state.batch);
        state.error = message;
    }
    async function open() {
        if (disposed || client || state.status !== 'connecting') return;
        try {
            await inspectModel();
            if (disposed) return;
            const link = await connect(undefined, receive);
            if (disposed) {
                await link.dispose();
                return;
            }
            client = link;
            void link.closed.then(() => {
                if (!disposed && state.status !== 'closed')
                    disconnect(
                        link.closeCode === 1013
                            ? '接收速度跟不上事件流，连接已关闭（1013）。请减少单次输出量。'
                            : '连接已断开。重新连接只保留未发送的草稿，不会重试之前的操作。',
                    );
            });
            const [history] = await Promise.all([
                link.call('chat.history', {}),
                // chat.start already streams every business event for its request.
                // A second copy of each text/output delta wastes the bounded send queue.
                link.subscribe({ layers: ['diagnostic'] }),
            ]);
            if (disposed || lifetime.signal.aborted) return;
            state.cwd = history.cwd;
            state.status = 'ready';
            if (state.configured) void describe();
        } catch (error) {
            if (!lifetime.signal.aborted) disconnect(error instanceof Error ? error.message : '无法连接会话服务。');
            await client?.dispose();
        }
    }
    // Checking the relay never creates a second socket, subscription or turn.
    async function recheck() {
        if (disposed || !client || state.status !== 'ready') return false;
        const previous = state.configured;
        checking = new AbortController();
        const signal = AbortSignal.any([lifetime.signal, checking.signal]);
        state.status = 'checking';
        try {
            await inspectModel(signal);
            if (signal.aborted) return false;
            if (state.configured && !previous) void describe();
            return state.configured;
        } catch (error) {
            if (signal.aborted) return false;
            state.configured = false;
            state.modelError =
                error instanceof Error && !(error instanceof TypeError)
                    ? error.message
                    : '无法检测模型连接，请检查网络。';
            if (state.expired) {
                disconnect(state.modelError);
                await client.dispose();
            }
            return false;
        } finally {
            checking = undefined;
            if (state.status === 'checking') state.status = 'ready';
        }
    }
    async function send() {
        const draft = state.draft;
        const message = draft.trim();
        if (!message || disposed || state.status !== 'ready' || !client) return;
        const images = [...state.images];
        if (state.remote || !state.configured) {
            if (!(await recheck()) || lifetime.signal.aborted || state.status !== 'ready') return;
            // A user may edit the draft while the remote readiness check is in flight.
            if (
                state.draft !== draft ||
                state.images.length !== images.length ||
                images.some((path, i) => path !== state.images[i])
            ) {
                state.error = '草稿已修改，本次未发送。';
                return;
            }
        }
        const id = crypto.randomUUID();
        const turn = shallowReactive<Turn>({
            id,
            message,
            images,
            events: [],
            gap: false,
        });
        if (!state.turns.length) state.title = message.split('\n')[0]!.slice(0, 50);
        state.turns.push(turn);
        if (state.turns.length > 128) {
            const evicted = state.turns.shift()!;
            buffer.forget(evicted);
            if (state.batch?.turn === evicted.id) state.batch = undefined;
            state.gap = true;
        }
        state.images = [];
        state.draft = '';
        state.status = 'running';
        state.updated = Date.now();
        state.error = '';
        try {
            turn.response = await client.call(
                'chat.start',
                { text: message, images: turn.images },
                { turn: id, span: crypto.randomUUID() },
            );
            state.cwd = turn.response.cwd;
        } catch (error) {
            turn.error =
                error instanceof Error && 'code' in error && error.code === 'CANCELLED'
                    ? '已停止生成，已执行的命令不会回滚。'
                    : error instanceof Error
                      ? error.message
                      : '请求失败';
        } finally {
            buffer.flush();
            // The result now owns the final text. Keep any earlier public messages.
            if (turn.response && turn.display) turn.display = { ...turn.display, current: '' };
            if (state.batch?.turn === turn.id) state.batch = settle(state.batch);
            if (busy.value) state.status = 'ready';
            state.revision++;
        }
    }
    async function cancel() {
        if (state.status === 'checking') {
            checking?.abort();
            return;
        }
        if (state.status !== 'running') return;
        state.status = 'cancelling';
        try {
            await client?.call('chat.cancel', {});
        } catch (error) {
            state.error = String(error);
            if (state.status === 'cancelling') state.status = 'running';
        }
    }
    async function reset() {
        if (disposed || !client || state.status !== 'ready') return;
        state.status = 'resetting';
        try {
            await client.call('chat.reset', {});
            state.turns.length = 0;
            state.batch = undefined;
            state.images = [];
            state.title = '新对话';
            state.gap = false;
            state.error = '';
            buffer.reset();
            state.cwd = (await client.call('chat.history', {})).cwd;
        } catch (error) {
            state.error = String(error);
        } finally {
            if (state.status === 'resetting') state.status = 'ready';
        }
    }
    async function describe() {
        if (!state.configured || !client || lifetime.signal.aborted) return;
        state.modelError = '';
        try {
            const model = await client.call('model.describe', {});
            if (state.configured && !lifetime.signal.aborted) state.model = model;
        } catch (error) {
            if (state.configured && !lifetime.signal.aborted) state.modelError = String(error);
        }
    }
    async function dispose() {
        disposed = true;
        if (state.status !== 'closed') disconnect('连接已关闭。重新连接会建立新的对话。');
        buffer.reset();
        await client?.dispose();
    }
    Object.assign(state, {
        busy,
        project,
        last,
        context,
        gauge,
        workers,
        open,
        recheck,
        send,
        cancel,
        reset,
        describe,
        dispose,
    });
    return state as typeof state & {
        busy: boolean;
        project: string;
        workers: Member[];
        last: Turn | undefined;
        context: ReturnType<typeof contextReport>;
        gauge: Reading['estimate'];
        open: typeof open;
        recheck: typeof recheck;
        send: typeof send;
        cancel: typeof cancel;
        reset: typeof reset;
        describe: typeof describe;
        dispose: typeof dispose;
    };
}
