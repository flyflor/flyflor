import { mkdtemp, rm } from 'node:fs/promises';
import { Container } from '../../src/container';
import { Config, type ModelConfiguration } from '../../src/config';
import { provider } from '../web/provider';

export function source(model: ModelConfiguration) {
    if (
        Boolean(model.switch) === Boolean(model.dsh) ||
        !model.apiKey?.trim() ||
        model.protocol !== 'openai' ||
        new URL(model.baseUrl).protocol !== 'https:'
    )
        throw new Error('Set one local CC Switch or dsh reference for an HTTPS OpenAI-compatible provider');
    return model.apiKey;
}

// The server receives a single model endpoint, never a browser credential or a local shell.
export async function link(host: string) {
    if (process.platform === 'win32' || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(host))
        throw new Error('Expected a trusted SSH alias on a Unix client');
    const container = new Container();
    const directory = await mkdtemp('/tmp/flyflor-');
    let stop: (() => Promise<void>) | undefined;
    let child: Bun.Subprocess | undefined;
    let stopping = false;
    const close = () => {
        stopping = true;
        child?.kill('SIGTERM');
    };
    try {
        const config = await container.resolve(Config);
        const { model } = await config.load();
        const key = source(model);
        const socket = directory + '/provider.sock';
        // sshd binds a fresh path. Only the remote owner may promote it to the stable address.
        const id = crypto.randomUUID().replaceAll('-', '');
        const remote = '/run/flyflor-' + id + '.sock';
        const script = await Bun.file(new URL('./relay.py', import.meta.url)).text();
        const command = "exec python3 -I -c '" + script.replaceAll("'", `'"'"'`) + "' " + id;
        stop = await provider(socket, model, key);
        child = Bun.spawn(
            [
                'ssh',
                '-T',
                '-S',
                'none',
                '-o',
                'BatchMode=yes',
                '-o',
                'StrictHostKeyChecking=yes',
                '-o',
                'ExitOnForwardFailure=yes',
                '-R',
                remote + ':' + socket,
                host,
                command,
            ],
            { stdin: 'pipe', stdout: 'inherit', stderr: 'inherit' },
        );
        for (const event of ['SIGINT', 'SIGTERM'] as const) process.once(event, close);
        const code = await child.exited;
        if (code && !stopping) throw new Error('SSH model link failed (exit ' + code + ')');
    } finally {
        for (const event of ['SIGINT', 'SIGTERM'] as const) process.off(event, close);
        await stop?.();
        await container.dispose();
        await rm(directory, { recursive: true, force: true });
    }
}
if (import.meta.main) {
    try {
        await link(process.argv[2] ?? '');
    } catch (error) {
        process.stderr.write((error instanceof Error ? error.message : 'Model link failed') + '\n');
        process.exitCode = 1;
    }
}
