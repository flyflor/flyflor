import { test, expect, beforeEach, afterEach } from 'bun:test';
import { Container } from '../container';
import { Decision } from './service';
import { Config } from '../config';
let container: Container, service: Decision;
beforeEach(async () => {
    container = new Container();
    service = await container.resolve(Decision);
});
afterEach(async () => {
    await container.dispose();
});
const q = { state: 'one', question: 'Does this fit?', type: 'noul' } as const;
test('supports choice, score and yes/no, rejects duplicate labels or mixed shapes', () => {
    const pair = { type: 'choice', question: 'Choose', state: 'example', options: ['a', 'b'] };
    expect(service.validate([pair, q, { ...pair, type: 'score' }])).toHaveLength(3);
    for (const data of [
        null,
        [],
        [{}],
        Array(17).fill(q),
        [{ ...q, options: [] }],
        [{ ...pair, options: ['a', 'a'] }],
        [{ ...q, state: 'a'.repeat(8193) }],
    ])
        expect(() => service.validate(data)).toThrow();
});
test('explicit local failures and cancellation never trigger model requests', async () => {
    const config = await container.resolve(Config);
    const settings = config.parse(Bun.JSONC.parse(await Bun.file('example/config.jsonc').text())).decision!;
    const signal = new AbortController().signal;
    await expect(service.infer([q], undefined, {}, signal)).rejects.toThrow('unavailable');
    await expect(service.infer([q], { ...settings, graph: 'absent.onnx' }, {}, signal)).rejects.toThrow(
        'could not be loaded',
    );
    await expect(service.infer([q], settings, {}, AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' });
    const events = service.events.snapshot();
    expect(events.filter((e) => e.name === 'decision.infer.failed')).toHaveLength(2);
    expect(events.filter((e) => e.name === 'decision.infer.cancelled')).toHaveLength(1);
    expect(events.some((e) => e.name === 'model.call.started')).toBe(false);
});
test('during initial load a cancelled decision closes its descendants before its own terminal', async () => {
    const config = await container.resolve(Config);
    const settings = config.parse(Bun.JSONC.parse(await Bun.file('example/config.jsonc').text())).decision!;
    const control = new AbortController();
    const stop = service.events.subscribe({ names: ['decision.load.started'] }, () => control.abort());
    await expect(service.infer([q], settings, { session: crypto.randomUUID() }, control.signal)).rejects.toMatchObject({
        name: 'AbortError',
    });
    stop();
    const events = service.events.snapshot().filter((e) => e.name.startsWith('decision.'));
    expect(events.map((e) => e.name)).toEqual([
        'decision.infer.started',
        'decision.load.started',
        'decision.load.cancelled',
        'decision.infer.cancelled',
    ]);
    expect(events[1]!.parent).toBe(events[0]!.span);
});
