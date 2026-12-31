import { Engine } from './engine';
import type { Job, Reply } from './types';
declare const self: Worker;

class Host {
    private engine?: Engine;
    public constructor() {}
    public async perform(job: Job): Promise<Reply> {
        try {
            if (job.kind === 'load') {
                this.engine = new Engine(job.settings);
                await this.engine.load();
                return { ok: true };
            }
            if (job.kind === 'unload') {
                this.engine?.dispose();
                this.engine = undefined;
                return { ok: true };
            }
            if (!this.engine) throw new Error('Local model unavailable');
            const flag = new Int32Array(job.cancel);
            const result = job.questions.map((q, index) => {
                if (Atomics.load(flag, 0)) throw new Error('Cancelled');
                return this.engine!.infer(q, index);
            });
            return { ok: true, result };
        } catch (error) {
            if (job.kind === 'load') {
                this.engine?.dispose();
                this.engine = undefined;
            }
            return { ok: false, error: error instanceof Error ? error.message : 'Local inference failed' };
        }
    }
}
const host = new Host();
self.onmessage = async (event: MessageEvent<Job>) => self.postMessage(await host.perform(event.data));
