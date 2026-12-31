import { Component, Inject, Singleton } from '../container';
import { EventCenter, type Scope } from '../event';
import { Resource } from '../resource';
import type { Workspace } from '../project';
import type { ToolDefinition } from '../model';
export interface PromptPack {
    system: string;
    summary: string;
    omission: string;
}
export interface Templates {
    core: string;
    main: string;
    child: string;
    summary: string;
    omission: string;
    guide: string;
    rules: string;
    tools: ToolDefinition[];
}
@Component()
@Singleton()
export class Prompt {
    @Inject() public events!: EventCenter;
    @Inject() public resource!: Resource;
    public constructor() {}
    public async load(scope: Scope, signal: AbortSignal): Promise<Templates> {
        const op = this.events.begin('prompt.load', {}, scope);
        try {
            const read = async (name: string) => {
                const raw = await this.resource.text('prompts/' + name + '.md', op.scope, signal);
                const text = raw
                    .replace(/<!--[\s\S]*?-->/g, '')
                    .replace(/\n{3,}/g, '\n\n')
                    .trim();
                if (!text || text.includes('<!--')) throw new Error('Invalid template ' + name);
                return text;
            };
            const templates: Templates = {
                core: await read('system/core'),
                main: await read('agent/main'),
                child: await read('agent/child'),
                summary: await read('context/summary'),
                omission: await read('context/omission'),
                guide: await read('decision/guide'),
                rules: await read('project/rules'),
                tools: [],
            };
            for (const key of ['{{environment}}', '{{rules}}'])
                if (!templates.rules.includes(key)) throw new Error('Incomplete project template');
            for (const name of ['exec', 'cluster']) {
                const value = (await this.resource.json(
                    'prompts/tool/' + name + '.jsonc',
                    op.scope,
                    signal,
                )) as ToolDefinition;
                if (
                    !value ||
                    value.name !== name ||
                    typeof value.description !== 'string' ||
                    !value.description.trim() ||
                    value.input?.type !== 'object' ||
                    !value.input.properties ||
                    typeof value.input.properties !== 'object' ||
                    Array.isArray(value.input.properties) ||
                    !Object.keys(value.input.properties).length
                )
                    throw new Error('Invalid tool resource ' + name);
                templates.tools.push({ name, description: value.description, input: value.input });
            }
            op.finish(this.stats(JSON.stringify(templates)));
            return templates;
        } catch (error) {
            op.fail(error, signal);
            throw error;
        }
    }
    public render(t: Templates, role: 'main' | 'child', workspace: Workspace, scope: Scope): PromptPack {
        const op = this.events.begin('prompt.render', { role }, scope);
        try {
            const project = t.rules.replace(/{{(environment|rules)}}/g, (_, key) =>
                JSON.stringify(key === 'environment' ? workspace.environment : workspace.rules),
            );
            const system = [t.core, t[role], ...(role === 'main' ? [t.guide] : []), project].join('\n\n');
            const summary = [t.core, t.summary].join('\n\n');
            const stats = this.stats(system);
            this.stats(summary);
            op.finish(stats);
            return { system, summary, omission: t.omission };
        } catch (error) {
            op.fail(error);
            throw error;
        }
    }
    private stats(text: string) {
        const bytes = Buffer.byteLength(text);
        if (bytes > 1048576) throw new Error('Combined prompt exceeds one MiB');
        return { bytes, digest: new Bun.CryptoHasher('sha256').update(text).digest('hex') };
    }
}
