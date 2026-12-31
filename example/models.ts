import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, rename, rm } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import manifest from './models.json';
export type Candidate = keyof typeof manifest;
export async function digest(path: string) {
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(path)) hash.update(chunk);
    return hash.digest('hex');
}
export async function weights(name: Candidate, download = false) {
    if (!Object.hasOwn(manifest, name)) throw new Error('Unknown model ' + name);
    const entry = manifest[name];
    for (const [file, sum] of Object.entries(entry.files)) {
        const path = join('models', name, file);
        if (await Bun.file(path).exists()) {
            if ((await digest(path)) !== sum) throw new Error('Checksum mismatch. Existing file unchanged: ' + path);
            continue;
        }
        if (!download) throw new Error('Missing ' + path + '. Run bun run models ' + name);
        const base = process.env.HF_ENDPOINT ?? 'https://huggingface.co';
        const url = new URL(entry.id + '/resolve/' + entry.revision + '/' + file, base.replace(/\/+$/, '') + '/');
        if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Use an HTTPS model registry');
        await mkdir(dirname(path), { recursive: true });
        const temp = path + '.' + randomUUID();
        try {
            const result = await fetch(url);
            if (!result.ok || !result.body) throw new Error('Model download failed: ' + result.status + ' ' + file);
            await Bun.write(temp, result);
            if ((await digest(temp)) !== sum) throw new Error('Checksum mismatch for ' + file);
            await rename(temp, path);
        } finally {
            await rm(temp, { force: true });
        }
    }
    return entry;
}
if (import.meta.main) {
    const args = process.argv.slice(2);
    const config = Bun.JSONC.parse(await Bun.file('example/config.jsonc').text()) as { decision: { model: Candidate } };
    const names = args.includes('--all') ? Object.keys(manifest) : args.filter((s) => !s.startsWith('--'));
    if (!names.length) names.push(config.decision.model);
    for (const name of names) {
        await weights(name as Candidate, !args.includes('--verify'));
        console.log('Verified ' + name + ' · ' + manifest[name as Candidate].revision);
    }
}
