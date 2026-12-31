import { readFile, realpath, stat } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { Component, Inject, Singleton } from '../container';
import { EventCenter, type Scope } from '../event';

@Component()
@Singleton()
export class Resource {
    @Inject() public events!: EventCenter;
    public readonly root: string;
    public readonly compiled: boolean;
    public constructor() {
        const main = Bun.main.replaceAll('\\', '/');
        this.compiled = main.startsWith('/$bunfs/') || /^[A-Za-z]:\/~BUN\//i.test(main);
        this.root = resolve(
            process.env.FLYFLOR_PROJECT ??
                (this.compiled ? dirname(process.execPath) : resolve(import.meta.dir, '../..')),
        );
    }
    public async locate(file: string) {
        const root = await realpath(this.root);
        if (isAbsolute(file) || file.includes('\\') || file.includes('\0') || file.split('/').includes('..'))
            throw new Error('Resource path must stay inside the installation');
        const path = await realpath(resolve(root, file)),
            child = relative(root, path);
        if (child === '..' || child.startsWith('..' + sep) || isAbsolute(child))
            throw new Error('Resource symlink escapes installation');
        const info = await stat(path);
        if (!info.isFile()) throw new Error('Resource must be a regular file');
        return { path, bytes: info.size };
    }
    public async text(file: string, scope: Scope, signal?: AbortSignal) {
        return this.read(file, scope, signal, (text) => text);
    }
    public async json(file: string, scope: Scope, signal?: AbortSignal): Promise<unknown> {
        return this.read(file, scope, signal, (text) => {
            try {
                return Bun.JSONC.parse(text);
            } catch {
                throw new Error('Invalid JSONC in ' + file);
            }
        });
    }
    private async read<T>(file: string, scope: Scope, signal: AbortSignal | undefined, decode: (text: string) => T) {
        const op = this.events.begin('resource.read', { resource: file }, scope);
        try {
            signal?.throwIfAborted();
            const { path, bytes } = await this.locate(file);
            if (bytes > 1048576) throw new Error('Resource exceeds one MiB');
            const raw = await readFile(path, { signal });
            signal?.throwIfAborted();
            if (raw.length > 1048576) throw new Error('Resource exceeds one MiB');
            const result = decode(new TextDecoder('utf-8', { fatal: true }).decode(raw));
            op.finish({ bytes: raw.length });
            return result;
        } catch (error) {
            op.fail(error, signal);
            throw error;
        }
    }
}
