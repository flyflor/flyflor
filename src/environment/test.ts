import { expect, test } from 'bun:test';
import { Container } from '../container';
import { Environment } from './service';
import { arch, platform, release, homedir } from 'node:os';
test('records system facts, the actual shell and only changed snapshots', async () => {
    const container = new Container();
    try {
        const env = await container.resolve(Environment);
        const first = env.observe('/first', {});
        expect(first).toMatchObject({
            home: homedir(),
            arch: arch(),
            platform: platform(),
            release: release(),
            cwd: '/first',
        });
        expect(first.shell.length).toBeGreaterThan(0);
        expect(Object.keys(first).sort()).toEqual(['arch', 'cwd', 'home', 'platform', 'release', 'shell']);
        expect(env.observe('/first', {}, first)).toEqual(first);
        env.observe('/second', {}, first);
        const events = env.events.snapshot();
        expect(events.filter((e) => e.name === 'environment.changed')).toHaveLength(2);
        expect(events.filter((e) => e.name === 'environment.observe.finished')).toHaveLength(3);
    } finally {
        await container.dispose();
    }
});
