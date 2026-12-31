import { ready } from '../deploy';
import { join } from 'node:path';
import { readFile } from 'node:fs/promises';
import { Access } from './access';
import { Gateway } from './gateway';
import { provider, available } from './provider';

export async function serve() {
    const credentials = process.env.CREDENTIALS_DIRECTORY!;
    const read = async (file: string) => (await readFile(join(credentials, file), 'utf8')).trim();
    const access = new Access(await read('access'), true);
    const model = (
        Bun.JSONC.parse(await readFile('config.jsonc', 'utf8')) as { model: { baseUrl: string; id: string } }
    ).model;
    const origin = process.env.FLYFLOR_ORIGIN!;
    if (!origin || new URL(origin).origin !== origin) throw new Error('Missing site origin');
    const key = await read('model').catch((error) => {
        if (error.code !== 'ENOENT') throw error;
        return undefined;
    });
    const relay = key ? undefined : '/run/flyflorlink/provider.sock';
    const stop = await provider('/run/flyflorprovider/model.sock', model, key, relay);
    const web = await Gateway.start(access, 'ws+unix:///run/flyfloragent/client.sock:/socket', {
        assets: 'web',
        origin,
        configured: relay ? () => available(relay) : true,
        port: 24739,
    });
    ready();
    for (const event of ['SIGTERM', 'SIGINT'] as const)
        process.once(event, async () => {
            await web.stop();
            await stop();
        });
}
if (import.meta.main) await serve();
