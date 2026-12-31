import { test, expect, afterEach, beforeEach, spyOn } from 'bun:test';
import { Container } from '../../container';
import { Exec } from './service';
import type { Workspace } from '../../project';
let exec: Exec, workspace: Workspace, container: Container;
const signal = new AbortController().signal;
beforeEach(async () => {
    container = new Container();
    exec = await container.resolve(Exec);
    workspace = await exec.project.discover(process.cwd(), {}, signal);
});
afterEach(async () => {
    await container.dispose();
});
test('validates command and working directory shapes', () => {
    for (const item of [
        {},
        { cwd: '' },
        { command: ' ' },
        { command: 'x\0' },
        { cwd: 'p', args: [] },
        { command: 12 },
        { command: 'x'.repeat(65537) },
    ])
        expect(() => exec.validate(item)).toThrow();
    expect(exec.validate({ cwd: 'a' })).toEqual({ cwd: 'a' });
});
test('preserves nonzero exit, separated streams, and no process directory change', async () => {
    const cwd = process.cwd();
    const command =
        process.platform === 'win32'
            ? 'echo out & echo err >&2 & exit /b 9'
            : 'printf "out\\n"; printf "err\\n" >&2; exit 9';
    const result = await exec.run({ command, cwd: 'src' }, workspace, {}, signal);
    if (!('stdout' in result)) throw new Error('no output');
    expect(result.stdout.trim()).toBe('out');
    expect(result.stderr.trim()).toBe('err');
    expect(result.exitCode).toBe(9);
    expect(workspace.cwd).toBe(cwd);
    expect(process.cwd()).toBe(cwd);
    const chunks = exec.events.snapshot().filter((e) => e.name === 'exec.output');
    expect(chunks.map((e) => e.data.sequence)).toEqual(chunks.map((_, i) => i));
    expect(chunks.at(-1)?.data.bytes).toBe(result.bytes);
});
test('preserves a quoted executable and literal shell operators inside a quoted argument', async () => {
    const command = `"${process.execPath}" -e "process.stdout.write('left & right | next')"`;
    const result = await exec.run({ command }, workspace, {}, signal);
    if (!('stdout' in result)) throw new Error('no output');
    expect(result.stderr).toBe('');
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe('left & right | next');
    expect(result.truncated).toBe(false);
});
test('bounds both streams together with ordered Unicode-safe fragments and a single truncation marker', async () => {
    const executable = process.execPath.replaceAll('"', '');
    const result = await exec.run(
        { command: '"' + executable + '" -e "process.stdout.write(String.fromCodePoint(128204).repeat(50000))"' },
        workspace,
        {},
        signal,
    );
    if (!('stdout' in result)) throw new Error('no output');
    expect(result.stderr).toBe('');
    expect(result.exitCode).toBe(0);
    expect(result.truncated).toBe(true);
    expect(result.bytes).toBe(200000);
    expect(result.stdout).toBe('📌'.repeat(30000));
    const events = exec.events.snapshot();
    expect(events.filter((e) => e.name === 'exec.truncated')).toHaveLength(1);
    const chunks = events.filter((e) => e.name === 'exec.output');
    expect(chunks.map((e) => e.data.text).join('')).toBe(result.stdout);
    expect(chunks.every((item, i) => item.data.sequence === i && item.data.text.length <= 4096)).toBe(true);
});
test('cancels a running command from an output event and records one terminal', async () => {
    const input = new AbortController();
    exec.events.subscribe({ names: ['exec.output'] }, () => input.abort());
    const command =
        process.platform === 'win32'
            ? 'echo ready & ping -t 127.0.0.1'
            : 'printf "ready\\n"; cat </dev/zero >/dev/null';
    await expect(exec.run({ command }, workspace, {}, input.signal)).rejects.toMatchObject({ name: 'AbortError' });
    const end = exec.events.snapshot().filter((e) => e.name.startsWith('exec.run.') && e.name !== 'exec.run.started');
    expect(end.map((e) => e.name)).toEqual(['exec.run.cancelled']);
});

test.skipIf(process.platform === 'win32')(
    'sweeps the same process group after the shell exits on cancellation',
    async () => {
        const input = new AbortController();
        const kill = spyOn(process, 'kill');
        const off = exec.events.subscribe({ names: ['exec.output'] }, () => input.abort());
        try {
            const command = 'printf "ready\\n"; cat </dev/zero >/dev/null';
            await expect(exec.run({ command }, workspace, {}, input.signal)).rejects.toMatchObject({
                name: 'AbortError',
            });
            const groups = kill.mock.calls
                .filter(([pid, signal]) => pid < 0 && signal === 'SIGKILL')
                .map(([pid]) => pid);
            expect(groups).toHaveLength(2);
            expect(groups[1]).toBe(groups[0]);
        } finally {
            off();
            kill.mockRestore();
        }
    },
);
