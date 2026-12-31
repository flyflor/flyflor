import { beforeEach, afterEach, expect, test, describe } from 'bun:test';
import { mkdir, mkdtemp, writeFile, readFile, symlink, rm, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Mock } from '../../example/mock';
import { Container } from '../container';
import { Config } from '../config';
import { Prompt } from '../prompt';
import { Project } from '../project';
import { Resource } from './service';

describe('Installation and project resources', () => {
    let container: Container, mock: Mock, resource: Resource, config: Config, prompt: Prompt, project: Project;
    const signal = new AbortController().signal;
    beforeEach(async () => {
        mock = await Mock.create();
        container = new Container();
        const previous = process.env.FLYFLOR_PROJECT;
        process.env.FLYFLOR_PROJECT = mock.root;
        try {
            resource = await container.resolve(Resource);
            config = await container.resolve(Config);
            prompt = await container.resolve(Prompt);
            project = await container.resolve(Project);
        } finally {
            if (previous === undefined) delete process.env.FLYFLOR_PROJECT;
            else process.env.FLYFLOR_PROJECT = previous;
        }
    });
    afterEach(async () => {
        await container.dispose();
        await mock.dispose();
    });
    test('reloads external prompts and configuration, strips translation and emits only metadata', async () => {
        const a = await prompt.load({}, signal);
        expect(a.tools.map((t) => t.name)).toEqual(['exec', 'cluster']);
        expect(a.core).not.toContain('<!--');
        expect(a.summary).not.toMatch(/[\u4e00-\u9fff]/);
        const initial = await config.load();
        expect(initial.agents).toEqual({ maxTasks: 8, concurrency: 4 });
        await mock.configure({ agents: { concurrency: 2 } });
        expect((await config.load()).agents.concurrency).toBe(2);
        await writeFile(join(mock.root, 'prompts/agent/main.md'), 'Private fixture\n<!-- 全量翻译 -->');
        const b = await prompt.load({}, signal);
        expect(b.main).toBe('Private fixture');
        expect(b.main).not.toBe(a.main);
        expect(JSON.stringify(config.events.snapshot())).not.toContain(mock.secret);
        expect(JSON.stringify(config.events.snapshot())).not.toContain(b.main);
        expect(config.events.snapshot().filter((e) => e.name === 'config.changed')).toHaveLength(2);
    });
    test('no partial snapshot for invalid, missing or oversized resources', async () => {
        const file = join(mock.root, 'prompts/agent/main.md');
        await writeFile(file, '<!-- comment -->');
        await expect(prompt.load({}, signal)).rejects.toThrow('Invalid template');
        await writeFile(file, 'x'.repeat(1_048_577));
        await expect(prompt.load({}, signal)).rejects.toThrow('one MiB');
        await writeFile(file, 'valid');
        await writeFile(join(mock.root, 'prompts/tool/exec.jsonc'), '{}');
        await expect(prompt.load({}, signal)).rejects.toThrow('Invalid tool resource');
        await rm(file);
        await expect(prompt.load({}, signal)).rejects.toThrow();
        await expect(resource.locate('../outside')).rejects.toThrow('inside');
        await expect(resource.locate(mock.cwd)).rejects.toThrow('inside');
        await expect(resource.locate('prompts')).rejects.toThrow('regular file');
        await writeFile(join(mock.root, 'config.jsonc'), '{"secret":"' + mock.secret + '",bogus');
        await expect(config.load()).rejects.toThrow('Invalid JSONC');
        expect(JSON.stringify(config.events.snapshot())).not.toContain(mock.secret);
    });
    test('validates user overrides, credentials and on-device settings before I/O', async () => {
        const source = config.parse(Bun.JSONC.parse(await readFile('example/config.jsonc', 'utf8')));
        for (const model of [
            { protocol: 'x' },
            { apiKey: 'x\ny' },
            { baseUrl: 'https://user:token@invalid.tld' },
            { baseUrl: 'file:///test' },
            { maxInputTokens: -1 },
            { id: 123 },
            { maxOutputTokens: 40, contextWindow: 20 },
            { modalities: [] },
            { stream: 'bad' },
            { apiKeyEnv: 'BAD-KEY' },
            { thinking: 'bad' },
        ])
            expect(() => config.parse({ ...source, model: { ...source.model, ...model } })).toThrow();
        for (const decision of [
            { model: '../foo' },
            { threads: 0 },
            { temperature: [1, 1] },
            { threshold: 1.2 },
            { architecture: 'bad' },
            { graph: 'C:\\file' },
        ])
            expect(() => config.parse({ ...source, decision: { ...source.decision, ...decision } })).toThrow();
        for (const agents of [{ maxTasks: 9 }, { maxTasks: 0 }, { concurrency: 17 }, { concurrency: 0 }])
            expect(() => config.parse({ ...source, agents })).toThrow();
        for (const context of [
            { targetRatio: 0.9 },
            { reserveTokens: -1 },
            { summaryCalls: 0 },
            { triggerRatio: 1 },
            { archiveThreshold: -1 },
        ])
            expect(() => config.parse({ ...source, context })).toThrow();
        expect(config.parse(source).decision?.model).toBe(source.decision!.model);
    });
    test('reads all matching guides in ancestry order, respects nearest Git root and loose working directory', async () => {
        const before = process.cwd(),
            child = join(mock.cwd, 'part');
        await writeFile(join(mock.cwd, 'claUDe.md'), 'guide');
        await writeFile(join(child, 'GEMINI.md'), 'child');
        const workspace = await project.discover(mock.cwd, {}, signal);
        expect(workspace.rules.map((x) => x.content)).toEqual(['ROOT_GUIDE', 'guide']);
        await project.change(workspace, 'part', {}, signal);
        expect(workspace.rules.map((x) => x.content)).toEqual(['ROOT_GUIDE', 'guide', 'child', 'PART_GUIDE']);
        expect((await project.discover(child, {}, signal, workspace)).digest).toBe(workspace.digest);
        await writeFile(join(child, '.git'), 'gitdir: elsewhere');
        expect((await project.discover(child, {}, signal)).rules.map((x) => x.content)).toEqual([
            'child',
            'PART_GUIDE',
        ]);
        await rm(join(child, '.git'));
        await rm(join(mock.cwd, '.git'), { recursive: true });
        expect((await project.discover(child, {}, signal)).rules.map((x) => x.content)).toEqual([
            'child',
            'PART_GUIDE',
        ]);
        const cwd = workspace.cwd;
        await expect(project.change(workspace, 'missing', {}, signal)).rejects.toThrow();
        expect(workspace.cwd).toBe(cwd);
        expect(process.cwd()).toBe(before);
    });
    test.skipIf(process.platform === 'win32')('blocks symlinks escaping an installation or a rule root', async () => {
        const outside = await mkdtemp(join(tmpdir(), 'flyflor-outside-'));
        try {
            await writeFile(join(outside, 'data'), 'outside');
            await symlink(join(outside, 'data'), join(mock.root, 'link'));
            await expect(resource.locate('link')).rejects.toThrow('escapes');
            await symlink(join(outside, 'data'), join(mock.cwd, 'GEMINI.md'));
            await expect(project.discover(mock.cwd, {}, signal)).rejects.toThrow('escapes');
        } finally {
            await rm(outside, { recursive: true, force: true });
        }
    });
});
