import { dirname, join, resolve, relative, isAbsolute, sep } from 'node:path';
import { readFile, readdir, realpath, stat } from 'node:fs/promises';
import { Component, Inject, Singleton } from '../container';
import { EventCenter, type Scope } from '../event';
import { Environment, type Snapshot } from '../environment';

export interface Rule {
    file: string;
    content: string;
}
export interface Workspace {
    root: string;
    cwd: string;
    rules: Rule[];
    environment: Snapshot;
    digest: string;
}

@Component()
@Singleton()
export class Project {
    @Inject() public events!: EventCenter;
    @Inject() public environment!: Environment;
    public constructor() {}
    public async discover(
        directory: string,
        scope: Scope,
        signal: AbortSignal,
        previous?: Workspace,
    ): Promise<Workspace> {
        const op = this.events.begin('project.discover', { cwd: directory }, scope);
        try {
            signal.throwIfAborted();
            const cwd = await realpath(directory);
            if (!(await stat(cwd)).isDirectory()) throw new Error('Working directory must be a directory');
            const chain: string[] = [];
            for (let current = cwd; ; current = dirname(current)) {
                signal.throwIfAborted();
                chain.unshift(current);
                try {
                    const git = await stat(join(current, '.git'));
                    if (git.isDirectory() || git.isFile()) break;
                } catch (error) {
                    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
                }
                if (dirname(current) === current) {
                    chain.splice(0, chain.length, cwd);
                    break;
                }
            }
            const root = chain[0]!,
                rules: Rule[] = [];
            let bytes = 0;
            for (const folder of chain) {
                signal.throwIfAborted();
                const names = (await readdir(folder))
                    .filter((name) => /^(agents|claude|cluade|gemini)\.md$/i.test(name))
                    .sort();
                for (const name of names) {
                    const file = join(folder, name);
                    const load = this.events.begin('resource.read', { resource: file }, op.scope);
                    try {
                        const path = await realpath(file),
                            child = relative(root, path);
                        if (child === '..' || child.startsWith('..' + sep) || isAbsolute(child))
                            throw new Error('Rule symlink escapes project root');
                        const info = await stat(path);
                        if (!info.isFile() || info.size + bytes > 1048576 || rules.length >= 128)
                            throw new Error('Invalid or oversized project rules');
                        const content = await readFile(path, { signal });
                        bytes += content.byteLength;
                        if (bytes > 1048576) throw new Error('Project rules exceed one MiB');
                        rules.push({ file, content: new TextDecoder('utf-8', { fatal: true }).decode(content) });
                        load.finish({ bytes: content.length });
                    } catch (error) {
                        load.fail(error, signal);
                        throw error;
                    }
                }
            }
            signal.throwIfAborted();
            const files = rules.map((rule) => rule.file),
                digest = new Bun.CryptoHasher('sha256').update(JSON.stringify(rules)).digest('hex');
            op.note('project.rules', { files, bytes, changed: previous?.digest !== digest });
            const environment = this.environment.observe(cwd, op.scope, previous?.environment);
            op.finish({ root, files });
            return { root, cwd, rules, digest, environment };
        } catch (error) {
            op.fail(error, signal);
            throw error;
        }
    }
    public async change(workspace: Workspace, cwd: string, scope: Scope, signal: AbortSignal) {
        const directory = resolve(workspace.cwd, cwd);
        const op = this.events.begin('project.change', { cwd: directory }, scope);
        try {
            const next = await this.discover(directory, op.scope, signal, workspace);
            signal.throwIfAborted();
            Object.assign(workspace, next);
            op.finish({ cwd: next.cwd });
            return { cwd: next.cwd, files: next.rules.map((rule) => rule.file) };
        } catch (error) {
            op.fail(error, signal);
            throw error;
        }
    }
}
