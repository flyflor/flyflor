import { arch, platform, release, homedir, userInfo } from 'node:os';
import { Component, Inject, Singleton } from '../container';
import { EventCenter, type Scope } from '../event';
export interface Snapshot {
    platform: string;
    arch: string;
    release: string;
    cwd: string;
    home: string;
    shell: string;
}
@Component()
@Singleton()
export class Environment {
    @Inject() public events!: EventCenter;
    public constructor() {}
    public observe(cwd: string, scope: Scope, previous?: Snapshot): Snapshot {
        const op = this.events.begin('environment.observe', {}, scope);
        try {
            let shell: string;
            if (process.platform === 'win32') shell = process.env.ComSpec || process.env.COMSPEC || 'cmd.exe';
            else {
                let login: string | null = null;
                try {
                    login = userInfo().shell;
                } catch {
                    /* Minimal installations may omit the passwd database. */
                }
                const executable = [process.env.SHELL, login, '/bin/sh'].find(
                    (file) => !!file && file !== 'unknown' && !!Bun.which(file),
                );
                if (!executable) throw new Error('No executable shell found');
                shell = executable;
            }
            const info = { platform: platform(), arch: arch(), release: release(), home: homedir(), shell, cwd };
            if (!previous || previous.cwd !== cwd || previous.shell !== shell)
                op.note('environment.changed', { cwd, shell });
            op.finish({ platform: info.platform, arch: info.arch, shell });
            return info;
        } catch (error) {
            op.fail(error);
            throw error;
        }
    }
}
