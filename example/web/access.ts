import { randomBytes } from 'node:crypto';
import { mkdir, open, writeFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

type Ticket = { expires: number; close: Set<() => void> };
export class Access {
    private readonly sessions: Map<string, Ticket>;
    private readonly attempts: Map<string, number[]>;
    private readonly hash: string;
    private readonly cookie: string;
    private readonly secure: boolean;
    private checking: number;
    public constructor(hash: string, secure: boolean) {
        if (!hash.startsWith('$argon2id$')) throw new Error('An Argon2id password hash is required');
        this.hash = hash;
        this.secure = secure;
        this.cookie = secure ? '__Host-flyflor' : 'flyflor';
        this.sessions = new Map();
        this.attempts = new Map();
        this.checking = 0;
    }
    public static async local() {
        const path = join(homedir(), '.flyflor', '.config', 'access');
        let password = process.env.FLYFLOR_PASSWORD;
        if (!password) {
            await mkdir(join(homedir(), '.flyflor', '.config'), { recursive: true, mode: 0o700 });
            try {
                await writeFile(path, randomBytes(24).toString('base64url') + '\n', { mode: 0o600, flag: 'wx' });
            } catch (error) {
                if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
            }
            const file = await open(
                path,
                constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0),
            );
            try {
                const info = await file.stat();
                if (!info.isFile() || info.size > 1024 || (process.platform !== 'win32' && (info.mode & 0o077) !== 0))
                    throw new Error('Use a private, regular password file');
                password = (await file.readFile('utf8')).trim();
            } finally {
                await file.close();
            }
            process.stderr.write('Flyflor local password file: ' + path + '\n');
        }
        if (password.trim().length < 16 || password.length > 256)
            throw new Error('Set a 16–256 character web password');
        return new Access(await Bun.password.hash(password, { algorithm: 'argon2id' }), false);
    }
    public key(request: Request) {
        const field = request.headers
            .get('cookie')
            ?.split(';')
            .map((s) => s.trim())
            .find((s) => s.startsWith(this.cookie + '='));
        return field?.slice(this.cookie.length + 1) ?? '';
    }
    public get(id: string): Ticket | undefined {
        const session = this.sessions.get(id);
        if (session && Date.now() >= session.expires) {
            this.invalidate(id);
            return;
        }
        return session;
    }
    public async login(request: Request, address: string) {
        const now = Date.now();
        for (const [ip, values] of this.attempts) if (values.at(-1)! <= now - 60000) this.attempts.delete(ip);
        const recent = (this.attempts.get(address) ?? []).filter((at) => at > now - 60000);
        if (this.checking >= 3 || this.attempts.size >= 1024 || recent.length >= 6) return { status: 429 };
        recent.push(now);
        this.attempts.set(address, recent);
        this.checking++;
        try {
            const data = (await request.json().catch(() => null)) as { password?: unknown } | null;
            const password = data?.password;
            if (
                typeof password !== 'string' ||
                password.length > 256 ||
                !(await Bun.password.verify(password, this.hash))
            )
                return { status: 401 };
            this.attempts.delete(address);
            this.invalidate(this.key(request));
            for (const id of this.sessions.keys()) this.get(id);
            if (this.sessions.size >= 32) this.invalidate(this.sessions.keys().next().value!);
            const id = randomBytes(32).toString('hex');
            this.sessions.set(id, { expires: Date.now() + 12 * 3600_000, close: new Set() });
            return { status: 204, cookie: this.token(id, 43200) };
        } finally {
            this.checking--;
        }
    }
    public logout(id: string) {
        this.invalidate(id);
        return this.token('', 0);
    }
    public dispose() {
        for (const id of this.sessions.keys()) this.invalidate(id);
    }
    private token(id: string, age: number) {
        return (
            this.cookie +
            '=' +
            id +
            '; Path=/; Max-Age=' +
            age +
            '; HttpOnly; SameSite=Strict' +
            (this.secure ? '; Secure' : '')
        );
    }
    private invalidate(id: string) {
        const session = this.sessions.get(id);
        this.sessions.delete(id);
        if (session) for (const drop of session.close) drop();
    }
}
