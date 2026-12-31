import { afterEach, describe, expect, test } from 'bun:test';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Container } from '../../container';
import { ImageService } from './service';

const PNG = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aU2QAAAAASUVORK5CYII=',
    'base64',
);
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]), Buffer.from('JFIF\0', 'latin1')]);
const GIF = Buffer.concat([Buffer.from('GIF89a', 'latin1'), Buffer.from([0x01, 0x00, 0x01, 0x00])]);
const WEBP = Buffer.concat([
    Buffer.from('RIFF', 'latin1'),
    Buffer.from([0x1a, 0x00, 0x00, 0x00]),
    Buffer.from('WEBP', 'latin1'),
    Buffer.from('VP8 ', 'latin1'),
]);

class Fixture {
    public readonly container: Container;
    public directory: string;
    public workspace: string;
    public image: ImageService | undefined;

    public constructor() {
        this.container = new Container();
        this.directory = '';
        this.workspace = '';
        this.image = undefined;
    }

    public async start(): Promise<void> {
        this.directory = await mkdtemp(join(tmpdir(), 'flyflor-image-'));
        this.workspace = join(this.directory, 'workspace');
        await mkdir(this.workspace, { recursive: true });
        this.image = await this.container.resolve(ImageService);
    }

    public service(): ImageService {
        if (!this.image) throw new Error('Fixture is not started');
        return this.image;
    }

    public target(relative: string): string {
        return join(this.workspace, relative);
    }

    public async dispose(): Promise<void> {
        await this.container.dispose();
        if (this.directory) await rm(this.directory, { recursive: true, force: true });
    }
}

const fixtures: Fixture[] = [];
afterEach(async () => {
    for (const fixture of fixtures.splice(0)) await fixture.dispose();
});

const prepare = async (): Promise<Fixture> => {
    const fixture = new Fixture();
    fixtures.push(fixture);
    await fixture.start();
    return fixture;
};

describe('Image reading', () => {
    test('recognizes PNG, JPEG, GIF and WebP by magic bytes instead of extension', async () => {
        const fixture = await prepare();
        const images: [string, Buffer, string][] = [
            ['alpha.png', PNG, 'image/png'],
            ['photo.jpg', JPEG, 'image/jpeg'],
            ['animation.gif', GIF, 'image/gif'],
            ['picture.webp', WEBP, 'image/webp'],
            ['renamed.txt', PNG, 'image/png'],
        ];
        for (const [name, bytes, mediaType] of images) {
            await writeFile(fixture.target(name), bytes);
            const result = await fixture.service().read({ path: name }, fixture.workspace);
            expect(result).toEqual({
                path: resolve(fixture.workspace, name),
                mediaType,
                bytes: bytes.byteLength,
                data: bytes.toString('base64'),
            });
        }
    });

    test('accepts absolute paths and resolves relative paths against the given cwd', async () => {
        const fixture = await prepare();
        await writeFile(fixture.target('absolute.png'), PNG);
        expect(await fixture.service().read({ path: fixture.target('absolute.png') }, '/unrelated-cwd')).toEqual({
            path: fixture.target('absolute.png'),
            mediaType: 'image/png',
            bytes: PNG.byteLength,
            data: PNG.toString('base64'),
        });
        const nested = fixture.target('nested');
        await mkdir(nested);
        await writeFile(join(nested, 'relative.png'), PNG);
        expect(await fixture.service().read({ path: 'relative.png' }, nested)).toEqual({
            path: resolve(nested, 'relative.png'),
            mediaType: 'image/png',
            bytes: PNG.byteLength,
            data: PNG.toString('base64'),
        });
    });

    test('rejects invalid parameters before touching the filesystem', async () => {
        const fixture = await prepare();
        const service = fixture.service();
        await expect(service.read(null, fixture.workspace)).rejects.toThrow('params');
        await expect(service.read([], fixture.workspace)).rejects.toThrow('params');
        await expect(service.read('image.png', fixture.workspace)).rejects.toThrow('params');
        await expect(service.read({}, fixture.workspace)).rejects.toThrow('path');
        await expect(service.read({ path: '' }, fixture.workspace)).rejects.toThrow('path');
        await expect(service.read({ path: 42 }, fixture.workspace)).rejects.toThrow('path');
        await expect(service.read({ path: 'alpha\0.png' }, fixture.workspace)).rejects.toThrow('path');
        await expect(service.read({ path: 'alpha.png' }, '')).rejects.toThrow('cwd');
        await expect(service.read({ path: 'alpha.png' }, 42 as unknown as string)).rejects.toThrow('cwd');
        await expect(service.read({ path: 'alpha.png' }, 'bad\0cwd')).rejects.toThrow('cwd');
    });

    test('rejects unsupported formats, missing files, directories and empty files', async () => {
        const fixture = await prepare();
        const service = fixture.service();
        await writeFile(fixture.target('notes.png'), 'plain text');
        await expect(service.read({ path: 'notes.png' }, fixture.workspace)).rejects.toThrow('Unsupported image');
        await expect(service.read({ path: 'missing.png' }, fixture.workspace)).rejects.toThrow();
        await mkdir(fixture.target('folder.png'));
        await expect(service.read({ path: 'folder.png' }, fixture.workspace)).rejects.toThrow('regular file');
        await writeFile(fixture.target('empty.png'), Buffer.alloc(0));
        await expect(service.read({ path: 'empty.png' }, fixture.workspace)).rejects.toThrow(
            'between 1 byte and 4 MiB',
        );
    });

    test('rejects incomplete or mismatched magic signatures', async () => {
        const fixture = await prepare();
        const service = fixture.service();
        const cases: [string, Buffer][] = [
            ['short.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a])],
            ['short.jpg', Buffer.from([0xff, 0xd8])],
            ['riff.webp', Buffer.from('RIFF\x10\x00\x00\x00WAVEfmt ', 'latin1')],
            ['gif87a.txt', Buffer.from('GIF7', 'latin1')],
        ];
        for (const [name, bytes] of cases) {
            await writeFile(fixture.target(name), bytes);
            await expect(service.read({ path: name }, fixture.workspace)).rejects.toThrow('Unsupported image');
        }
    });

    test('enforces the four MiB limit before reading images into memory', async () => {
        const fixture = await prepare();
        const service = fixture.service();
        const oversized = Buffer.alloc(4 * 1024 * 1024 + 1);
        PNG.copy(oversized);
        await writeFile(fixture.target('oversized.png'), oversized);
        await expect(service.read({ path: 'oversized.png' }, fixture.workspace)).rejects.toThrow(
            'between 1 byte and 4 MiB',
        );
        const exact = Buffer.concat([PNG, Buffer.alloc(4 * 1024 * 1024 - PNG.byteLength)]);
        await writeFile(fixture.target('limit.png'), exact);
        expect(await service.read({ path: 'limit.png' }, fixture.workspace)).toEqual({
            path: fixture.target('limit.png'),
            mediaType: 'image/png',
            bytes: 4 * 1024 * 1024,
            data: exact.toString('base64'),
        });
    });

    test('rejects reads when the caller signal is already aborted', async () => {
        const fixture = await prepare();
        await writeFile(fixture.target('alpha.png'), PNG);
        const controller = new AbortController();
        controller.abort(new Error('cancelled before read'));
        await expect(
            fixture.service().read({ path: 'alpha.png' }, fixture.workspace, controller.signal),
        ).rejects.toThrow('cancelled before read');
    });
});
