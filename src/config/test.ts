import { afterEach, beforeEach, expect, test, spyOn } from 'bun:test';
import { mkdir, writeFile, rm, mkdtemp, chmod } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Container } from '../container';
import { Database } from 'bun:sqlite';
import { Config } from './service';
let container: Container, config: Config, home: string, store: string;
const reference = 'LOCAL_TEST_KEY';
const settings = { model: { id: 'fixture', baseUrl: 'https://example.test', protocol: 'openai', dsh: reference } };
beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), 'flyflor-home-'));
    await mkdir(join(home, '.dsh'), { mode: 0o700 });
    store = join(home, '.dsh', '.credentials.yaml');
    await writeFile(join(home, 'config.jsonc'), JSON.stringify(settings), { mode: 0o600 });
    const previous = process.env.FLYFLOR_PROJECT;
    process.env.FLYFLOR_PROJECT = home;
    try {
        container = new Container();
        config = await container.resolve(Config);
    } finally {
        if (previous === undefined) delete process.env.FLYFLOR_PROJECT;
        else process.env.FLYFLOR_PROJECT = previous;
    }
    const lookup = config.credential.lookup.bind(config.credential);
    spyOn(config.credential, 'lookup').mockImplementation((ref, url, scope, signal) =>
        lookup(ref, url, scope, signal, home),
    );
    const read = config.credential.read.bind(config.credential);
    spyOn(config.credential, 'read').mockImplementation((ref, scope, signal) => read(ref, scope, signal, home));
});
afterEach(async () => {
    await container.dispose();
    await rm(home, { recursive: true, force: true });
});
test('explicit dsh credential loads on each turn without publishing its name, location or secret', async () => {
    for (const key of [crypto.randomUUID(), crypto.randomUUID()]) {
        await writeFile(store, 'refs:\n  ' + reference + ': ' + key + '\n', { mode: 0o600 });
        const { model } = await config.load();
        expect(model.apiKey === key).toBe(true);
        expect(config.events.privacy.clean('observed ' + key)).toBe('observed [redacted]');
        const trace = JSON.stringify(config.events.snapshot());
        expect(trace).not.toContain(key);
        expect(trace).not.toContain(reference);
        expect(trace).not.toContain(home);
    }
    expect(config.events.snapshot().filter((e) => e.name === 'config.changed')).toHaveLength(2);
});
test('missing or malformed dsh data fails without leaking parser output or using another provider', async () => {
    for (const value of [
        undefined,
        'refs:\n  UNKNOWN: private-value',
        'refs:\n  LOCAL_TEST_KEY: [private-value',
        'refs:\n  LOCAL_TEST_KEY: {}',
    ]) {
        if (value) await writeFile(store, value, { mode: 0o600 });
        await expect(config.load()).rejects.toThrow('Unable to resolve model.dsh');
    }
    if (process.platform !== 'win32') {
        await writeFile(store, 'refs:\n  LOCAL_TEST_KEY: private-value');
        await chmod(store, 0o644);
        await expect(config.load()).rejects.toThrow('Unable to resolve model.dsh');
    }
    expect(JSON.stringify(config.events.snapshot())).not.toContain('private-value');
    for (const extra of [
        { apiKeyEnv: reference },
        { apiKey: 'test' },
        { dsh: '../file' },
        { dsh: '' },
        { dsh: null },
    ]) {
        expect(() => config.parse({ model: { ...settings.model, ...extra } })).toThrow();
    }
});

test('rejects non-scalar protocol, streaming and decision switches instead of coercing them', () => {
    for (const extra of [{ protocol: ['openai'] }, { stream: ['on'] }]) {
        expect(() => config.parse({ model: { ...settings.model, ...extra } })).toThrow();
    }
    expect(() => config.parse({ ...settings, decision: { enabled: 'false' } })).toThrow('decision.enabled');
});

const linked = { id: 'chat', protocol: 'openai', baseUrl: 'https://provider.test/v1', switch: 'fixture' };
async function catalog() {
    await mkdir(join(home, '.cc-switch'), { mode: 0o700 });
    const path = join(home, '.cc-switch', 'cc-switch.db');
    const db = new Database(path, { create: true });
    db.run('CREATE TABLE providers(app_type TEXT, id TEXT, settings_config TEXT)');
    await chmod(path, 0o600);
    await writeFile(join(home, 'config.jsonc'), JSON.stringify({ model: linked }));
    return { db, path };
}
test('loads only the selected OpenClaw row and re-reads credentials without exposing provider data', async () => {
    const { db } = await catalog();
    try {
        const other = crypto.randomUUID();
        db.run('INSERT INTO providers VALUES (?, ?, ?)', [
            'opencode',
            linked.switch,
            JSON.stringify({ apiKey: other }),
        ]);
        for (const secret of [crypto.randomUUID(), crypto.randomUUID()]) {
            db.run("DELETE FROM providers WHERE app_type='openclaw'");
            const raw = JSON.stringify({ api: 'openai-completions', baseUrl: linked.baseUrl + '/', apiKey: secret });
            db.run('INSERT INTO providers VALUES (?, ?, ?)', ['openclaw', linked.switch, raw]);
            const model = (await config.load()).model;
            expect(model.apiKey === secret).toBe(true);
            expect(config.events.privacy.clean(secret)).toBe('[redacted]');
            const events = JSON.stringify(config.events.snapshot());
            for (const value of [home, other, secret, linked.switch, linked.baseUrl])
                expect(events).not.toContain(value);
        }
        const reads = config.events
            .snapshot()
            .filter((e) => e.name === 'resource.read.started' && e.data.resource === 'cc-switch');
        expect(reads).toHaveLength(2);
        expect(db.query('SELECT count(*) AS count FROM providers').get()).toEqual({ count: 2 });
    } finally {
        db.close();
    }
});
test('CC Switch fails closed on a missing or ambiguous row, wrong endpoint, malformed config or broad permissions', async () => {
    const { db, path } = await catalog();
    const item = { api: 'openai-completions', baseUrl: linked.baseUrl, apiKey: 'private-value' };
    try {
        await expect(config.load()).rejects.toThrow('model.switch');
        for (const bad of [
            { ...item, baseUrl: 'https://different.test/v1' },
            { ...item, baseUrl: linked.baseUrl + '/other' },
            { ...item, api: 'different' },
            { ...item, apiKey: '' },
            null,
        ]) {
            db.run('DELETE FROM providers');
            db.run("INSERT INTO providers VALUES ('openclaw','fixture',?)", [
                bad ? JSON.stringify(bad) : 'private-value,',
            ]);
            await expect(config.load()).rejects.toThrow('model.switch');
        }
        db.run("INSERT INTO providers VALUES ('openclaw','fixture',?)", [JSON.stringify(item)]);
        await expect(config.load()).rejects.toThrow('model.switch');
        if (process.platform !== 'win32') {
            db.run('DELETE FROM providers WHERE rowid=1');
            await chmod(path, 0o644);
            await expect(config.load()).rejects.toThrow('model.switch');
        }
        expect(JSON.stringify(config.events.snapshot())).not.toContain('private-value');
        await expect(config.load({}, AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' });
        for (const patch of [
            { switch: '../db' },
            { switch: null },
            { protocol: 'auto' },
            { baseUrl: 'http://provider.test' },
            { dsh: reference },
            { apiKeyEnv: reference },
            { apiKey: 'another' },
        ]) {
            expect(() => config.parse({ model: { ...linked, ...patch } })).toThrow('model.switch');
        }
    } finally {
        db.close();
    }
});
