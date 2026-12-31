import { resolve } from 'node:path';
import { Component, Inject, Singleton } from '../../container';
import { EventCenter, type Scope } from '../../event';
import { Project, type Workspace } from '../../project';

export interface Command {
    command?: string;
    cwd?: string;
}
export interface Execution {
    cwd: string;
    stdout: string;
    stderr: string;
    exitCode: number | null;
    signal: string | null;
    bytes: number;
    truncated: boolean;
}

@Component()
@Singleton()
export class Exec {
    @Inject() public events!: EventCenter;
    @Inject() public project!: Project;
    public static readonly limit = 120000;
    public constructor() {}
    public validate(data: Record<string, unknown>): Command {
        const { command, cwd } = data;
        const valid = (v: unknown, n: number) =>
            typeof v === 'string' && !!v.trim() && v.length <= n && !v.includes('\0');
        if (
            (command === undefined && cwd === undefined) ||
            (command !== undefined && !valid(command, 65536)) ||
            (cwd !== undefined && !valid(cwd, 4096)) ||
            Object.keys(data).some((k) => k !== 'command' && k !== 'cwd')
        )
            throw new TypeError('Invalid exec arguments');
        return data;
    }
    public async run(input: Command, workspace: Workspace, scope: Scope, signal: AbortSignal) {
        signal.throwIfAborted();
        if (input.command === undefined) return this.project.change(workspace, input.cwd!, scope, signal);
        const cwd = resolve(workspace.cwd, input.cwd ?? '.'),
            shell = workspace.environment.shell;
        const command = input.command;
        const op = this.events.begin('exec.run', { command, cwd, shell }, scope);
        try {
            signal.throwIfAborted();
            const windows = process.platform === 'win32';
            // cmd /s /c strips the outer pair. Keep quotes inside the command verbatim.
            const args = windows ? [shell, '/d', '/s', '/c', '"' + command + '"'] : [shell, '-c', command];
            const child = Bun.spawn(args, {
                cwd,
                stdin: 'ignore',
                stdout: 'pipe',
                stderr: 'pipe',
                detached: !windows,
                windowsHide: true,
                windowsVerbatimArguments: windows,
            });
            let kill: Promise<void> | undefined;
            const abort = () => {
                kill ??= this.stop(child);
            };
            signal.addEventListener('abort', abort, { once: true });
            if (signal.aborted) abort();
            const result: Execution = {
                cwd,
                stdout: '',
                stderr: '',
                exitCode: null,
                signal: null,
                bytes: 0,
                truncated: false,
            };
            let sequence = 0;
            const consume = async (pipe: ReadableStream<Uint8Array>, stream: 'stdout' | 'stderr') => {
                const decoder = new TextDecoder();
                const output = this.events.privacy.stream((value) => {
                    result[stream] += value;
                    for (let offset = 0; offset < value.length;) {
                        let end = Math.min(offset + 4096, value.length);
                        if (end < value.length && /[\uD800-\uDBFF]/.test(value[end - 1]!)) end--;
                        op.note('exec.output', {
                            stream,
                            sequence: sequence++,
                            text: value.slice(offset, end),
                            bytes: result.bytes,
                        });
                        offset = end;
                    }
                });
                for await (const chunk of pipe) {
                    const remaining = Exec.limit - result.bytes;
                    result.bytes += chunk.length;
                    if (remaining > 0) output.push(decoder.decode(chunk.subarray(0, remaining), { stream: true }));
                    if (result.bytes > Exec.limit && !result.truncated) {
                        result.truncated = true;
                        op.note('exec.truncated', { limit: Exec.limit });
                    }
                }
                if (!result.truncated) output.push(decoder.decode());
                output.end(result.truncated);
            };
            try {
                const tasks = [consume(child.stdout, 'stdout'), consume(child.stderr, 'stderr'), child.exited];
                try {
                    await Promise.all(tasks);
                } catch (error) {
                    abort();
                    await Promise.allSettled(tasks);
                    throw error;
                }
                await kill;
                signal.throwIfAborted();
                result.exitCode = child.exitCode;
                result.signal = child.signalCode == null ? null : String(child.signalCode);
                op.finish({
                    exitCode: result.exitCode,
                    signal: result.signal,
                    bytes: result.bytes,
                    truncated: result.truncated,
                });
                return result;
            } finally {
                signal.removeEventListener('abort', abort);
            }
        } catch (error) {
            op.fail(error, signal);
            signal.throwIfAborted();
            throw error;
        }
    }
    private async stop(child: Bun.Subprocess) {
        try {
            if (process.platform === 'win32') {
                const command = Bun.spawn(['taskkill.exe', '/PID', String(child.pid), '/T', '/F'], {
                    stdin: 'ignore',
                    stdout: 'ignore',
                    stderr: 'ignore',
                    windowsHide: true,
                });
                if ((await command.exited) === 0) return;
            } else {
                process.kill(-child.pid, 'SIGKILL');
                // A fork in progress can join the group after the first signal.
                // Reap the shell before sweeping its group, without waiting on inherited pipes.
                await child.exited;
                try {
                    process.kill(-child.pid, 'SIGKILL');
                } catch {
                    // The group normally no longer exists.
                }
                return;
            }
        } catch {
            /* The process may have exited after cancellation. */
        }
        try {
            child.kill('SIGKILL');
        } catch {
            /* Already exited. */
        }
    }
}
