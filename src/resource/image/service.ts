import { EventCenter, type Scope } from '../../event';
import { readFile, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Component, Inject, Singleton } from '../../container';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff]);
const GIF = Buffer.from([0x47, 0x49, 0x46, 0x38]);
const RIFF = Buffer.from([0x52, 0x49, 0x46, 0x46]);
const WEBP = Buffer.from([0x57, 0x45, 0x42, 0x50]);

export interface ImageReadResult {
    path: string;
    mediaType: string;
    bytes: number;
    data: string;
}

@Component()
@Singleton()
export class ImageService {
    @Inject() public events!: EventCenter;
    private readonly limit: number;

    public constructor() {
        this.limit = 4 * 1024 * 1024;
    }

    public async read(params: unknown, cwd: string, signal?: AbortSignal, scope: Scope = {}): Promise<ImageReadResult> {
        const input = this.object(params);
        const path = this.target(input.path, cwd);
        const op = this.events.begin('resource.image', { path }, scope);
        try {
            signal?.throwIfAborted();
            const information = await stat(path);
            signal?.throwIfAborted();
            if (!information.isFile()) throw new Error('Image must be a regular file: ' + path);
            if (information.size < 1 || information.size > this.limit)
                throw new Error('Image must be between 1 byte and 4 MiB: ' + path);
            const bytes = await readFile(path, { signal });
            signal?.throwIfAborted();
            if (bytes.byteLength < 1 || bytes.byteLength > this.limit)
                throw new Error('Image must be between 1 byte and 4 MiB: ' + path);
            const mediaType = this.mediaType(bytes);
            if (!mediaType) throw new Error('Unsupported image format; expected PNG, JPEG, GIF or WebP: ' + path);
            op.finish({ bytes: bytes.byteLength, mediaType });
            return { path, mediaType, bytes: bytes.byteLength, data: bytes.toString('base64') };
        } catch (error) {
            op.fail(error, signal);
            throw error;
        }
    }

    private target(value: unknown, cwd: string): string {
        if (typeof cwd !== 'string' || cwd.length === 0 || cwd.includes('\0'))
            throw new Error('cwd must be a nonempty path');
        if (typeof value !== 'string' || value.length === 0 || value.includes('\0'))
            throw new Error('path must be a nonempty path');
        return resolve(cwd, value);
    }

    private mediaType(bytes: Buffer): string | undefined {
        if (bytes.length >= PNG.length && bytes.subarray(0, PNG.length).equals(PNG)) return 'image/png';
        if (bytes.length >= JPEG.length && bytes.subarray(0, JPEG.length).equals(JPEG)) return 'image/jpeg';
        if (bytes.length >= GIF.length && bytes.subarray(0, GIF.length).equals(GIF)) return 'image/gif';
        if (bytes.length >= 12 && bytes.subarray(0, RIFF.length).equals(RIFF) && bytes.subarray(8, 12).equals(WEBP))
            return 'image/webp';
        return undefined;
    }

    private object(value: unknown): Record<string, unknown> {
        if (value === null || typeof value !== 'object' || Array.isArray(value))
            throw new Error('params must be an object');
        return value as Record<string, unknown>;
    }
}
