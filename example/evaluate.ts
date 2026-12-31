import { Container } from '../src/container';
import { Decision, type Question } from '../src/decision';
import { Config } from '../src/config';
import { EventCenter } from '../src/event';
import { join } from 'node:path';

interface Case extends Question {
    answer: number;
}
class Evaluation {
    public constructor() {}
    public async run() {
        const cases = (await Bun.file(join(import.meta.dir, 'cases.json')).json()) as Case[];
        const catalog = await Bun.file(join(import.meta.dir, 'models.json')).json();
        const selected = process.argv.slice(2);
        const rows = [];
        for (const [model, entry] of Object.entries(catalog) as [string, { decision: unknown }][]) {
            if (selected.length && !selected.includes(model)) continue;
            const container = new Container();
            try {
                const decision = await container.resolve(Decision),
                    config = await container.resolve(Config),
                    events = await container.resolve(EventCenter);
                const source = Bun.JSONC.parse(await Bun.file(join(import.meta.dir, 'config.jsonc')).text()) as Record<
                    string,
                    unknown
                >;
                const settings = config.parse({ ...source, decision: entry.decision }).decision!;
                const questions = decision.validate(cases.map(({ answer, ...question }) => question));
                const input = new AbortController();
                const measure = async () => {
                    const start = performance.now();
                    const result = await decision.infer(
                        questions,
                        settings,
                        { session: crypto.randomUUID() },
                        input.signal,
                    );
                    const ms = Math.round(performance.now() - start);
                    const correct = result.map(
                        (r, i) => r.probabilities.indexOf(Math.max(...r.probabilities)) === cases[i]!.answer,
                    );
                    const answered = result.filter((r) => !r.uncertain);
                    return {
                        ms,
                        correct: correct.filter(Boolean).length,
                        total: result.length,
                        answered: answered.length,
                        accepted: correct.filter((hit, i) => hit && !result[i]!.uncertain).length,
                        missed: correct.flatMap((v, i) => (v ? [] : [i + 1])),
                    };
                };
                const cold = await measure(),
                    hot = await measure();
                const choices = cases.filter((q) => q.type === 'choice');
                const reversed = decision.validate(
                    choices.map(({ answer, options, ...q }) => ({ ...q, options: [...options!].reverse() })),
                );
                const permutation = await decision.infer(
                    reversed,
                    settings,
                    { session: crypto.randomUUID() },
                    input.signal,
                );
                const flipped = permutation.filter(
                    (answer, i) =>
                        answer.probabilities.indexOf(Math.max(...answer.probabilities)) ===
                        answer.options.length - 1 - choices[i]!.answer,
                ).length;
                const row = {
                    model,
                    flipped,
                    choices: choices.length,
                    cold: cold.ms,
                    warm: hot.ms,
                    top: hot.correct,
                    count: hot.total,
                    accepted: hot.accepted,
                    answered: hot.answered,
                    missed: hot.missed,
                    loaded: events.snapshot().filter((e) => e.name === 'decision.load.finished').length,
                };
                console.log(JSON.stringify(row));
                rows.push(row);
            } catch (error) {
                process.exitCode = 1;
                console.error(model, error);
            } finally {
                await container.dispose();
            }
        }
        if (!rows.length) throw new Error('No models evaluated');
    }
}
if (import.meta.main) await new Evaluation().run();
