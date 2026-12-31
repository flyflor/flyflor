import { CString, dlopen, linkSymbols, ptr, read, type Pointer } from 'bun:ffi';
export interface Tensor {
    name: string;
    shape: number[];
    values: number[];
    boolean?: boolean;
}

// Stable OrtApi v23 slots from Microsoft's onnxruntime_c_api.h. Only the CPU provider is used.
// OrtStatus is checked on each fallible call. Buffers outlive Run, and no native pointer leaves this worker.
function bindings(path: string) {
    const library = dlopen(path, { OrtGetApiBase: { args: [], returns: 'ptr' } });
    try {
        const base = library.symbols.OrtGetApiBase();
        if (!base) throw new Error('ONNX Runtime API unavailable');
        const lookup = linkSymbols({ get: { ptr: read.ptr(base) as Pointer, args: ['u32'], returns: 'ptr' } });
        const api = lookup.symbols.get(23);
        lookup.close();
        if (!api) throw new Error('ONNX Runtime API 23 required');
        const slot = (index: number) => read.ptr(api, index * 8) as Pointer;
        const functions = linkSymbols({
            message: { ptr: slot(2), args: ['ptr'], returns: 'ptr' },
            environment: { ptr: slot(3), args: ['i32', 'ptr', 'ptr'], returns: 'ptr' },
            disable: { ptr: slot(6), args: ['ptr'], returns: 'ptr' },
            session: { ptr: slot(7), args: ['ptr', 'ptr', 'ptr', 'ptr'], returns: 'ptr' },
            run: { ptr: slot(9), args: ['ptr', 'ptr', 'ptr', 'ptr', 'usize', 'ptr', 'usize', 'ptr'], returns: 'ptr' },
            options: { ptr: slot(10), args: ['ptr'], returns: 'ptr' },
            optimize: { ptr: slot(23), args: ['ptr', 'i32'], returns: 'ptr' },
            intra: { ptr: slot(24), args: ['ptr', 'i32'], returns: 'ptr' },
            inter: { ptr: slot(25), args: ['ptr', 'i32'], returns: 'ptr' },
            tensor: { ptr: slot(49), args: ['ptr', 'ptr', 'usize', 'ptr', 'usize', 'i32', 'ptr'], returns: 'ptr' },
            data: { ptr: slot(51), args: ['ptr', 'ptr'], returns: 'ptr' },
            type: { ptr: slot(60), args: ['ptr', 'ptr'], returns: 'ptr' },
            count: { ptr: slot(64), args: ['ptr', 'ptr'], returns: 'ptr' },
            shape: { ptr: slot(65), args: ['ptr', 'ptr'], returns: 'ptr' },
            memory: { ptr: slot(69), args: ['i32', 'i32', 'ptr'], returns: 'ptr' },
            freeEnv: { ptr: slot(92), args: ['ptr'], returns: 'void' },
            freeStatus: { ptr: slot(93), args: ['ptr'], returns: 'void' },
            freeMemory: { ptr: slot(94), args: ['ptr'], returns: 'void' },
            freeSession: { ptr: slot(95), args: ['ptr'], returns: 'void' },
            freeValue: { ptr: slot(96), args: ['ptr'], returns: 'void' },
            freeShape: { ptr: slot(99), args: ['ptr'], returns: 'void' },
            freeOptions: { ptr: slot(100), args: ['ptr'], returns: 'void' },
        });
        return {
            api: functions.symbols,
            close: () => {
                functions.close();
                library.close();
            },
        };
    } catch (error) {
        library.close();
        throw error;
    }
}
export class Cpu {
    private readonly lib: ReturnType<typeof bindings>;
    private readonly env: BigUint64Array;
    private readonly memory: BigUint64Array;
    private readonly session: BigUint64Array;
    private disposed: boolean;
    public constructor(library: string) {
        this.lib = bindings(library);
        this.disposed = false;
        this.env = new BigUint64Array(1);
        this.session = new BigUint64Array(1);
        this.memory = new BigUint64Array(1);
    }
    public load(path: string, threads: number) {
        const api = this.lib.api;
        const options = new BigUint64Array(1);
        try {
            this.check(api.environment(4, Buffer.from('flyflor\0'), this.env));
            this.check(api.disable(this.env[0]!));
            this.check(api.options(options));
            this.check(api.intra(options[0]!, threads));
            this.check(api.inter(options[0]!, 1));
            this.check(api.optimize(options[0]!, 1));
            this.check(api.memory(1, 0, this.memory));
            const graph = Buffer.from(path + '\0', process.platform === 'win32' ? 'utf16le' : 'utf8');
            this.check(api.session(this.env[0]!, graph, options[0]!, this.session));
        } finally {
            if (options[0]) api.freeOptions(options[0]);
        }
    }
    public predict(inputs: Tensor[], output: string, count: number): number[] {
        const api = this.lib.api;
        const tensors = new BigUint64Array(inputs.length),
            names = new BigUint64Array(inputs.length);
        const result = new BigUint64Array(1),
            shape = new BigUint64Array(1);
        const buffers: (Buffer | BigInt64Array | Uint8Array)[] = [];
        try {
            for (const [index, input] of inputs.entries()) {
                if (!input.values.length || input.shape.reduce((a, b) => a * b, 1) !== input.values.length)
                    throw new Error('Invalid tensor shape');
                const name = Buffer.from(input.name + '\0');
                names[index] = BigInt(ptr(name));
                const values = input.boolean
                    ? Uint8Array.from(input.values)
                    : BigInt64Array.from(input.values.map(BigInt));
                const dims = BigInt64Array.from(input.shape.map(BigInt));
                buffers.push(name, values, dims);
                this.check(
                    api.tensor(
                        this.memory[0]!,
                        values,
                        values.byteLength,
                        dims,
                        dims.length,
                        input.boolean ? 9 : 7,
                        tensors.subarray(index, index + 1),
                    ),
                );
            }
            const key = Buffer.from(output + '\0');
            buffers.push(key);
            this.check(
                api.run(
                    this.session[0]!,
                    null,
                    names,
                    tensors,
                    inputs.length,
                    BigUint64Array.of(BigInt(ptr(key))),
                    1,
                    result,
                ),
            );
            this.check(api.shape(result[0]!, shape));
            const type = new Int32Array(1),
                size = new BigUint64Array(1),
                data = new BigUint64Array(1);
            this.check(api.type(shape[0]!, type));
            this.check(api.count(shape[0]!, size));
            if (type[0] !== 1 || Number(size[0]) !== count) throw new Error('Unexpected decision output shape');
            this.check(api.data(result[0]!, data));
            const values = Array.from({ length: count }, (_, i) => read.f32(data[0]!, i * 4));
            if (!values.every(Number.isFinite)) throw new Error('Non-finite scores');
            return values;
        } finally {
            if (shape[0]) api.freeShape(shape[0]);
            if (result[0]) api.freeValue(result[0]);
            for (const tensor of tensors) if (tensor) api.freeValue(tensor);
            buffers.length = 0;
        }
    }
    public dispose() {
        if (this.disposed) return;
        this.disposed = true;
        const api = this.lib.api;
        if (this.session[0]) api.freeSession(this.session[0]);
        if (this.memory[0]) api.freeMemory(this.memory[0]);
        if (this.env[0]) api.freeEnv(this.env[0]);
        this.lib.close();
    }
    private check(status: Pointer | bigint | null) {
        if (!status) return;
        try {
            const text = this.lib.api.message(status);
            throw new Error(
                text ? new CString(Number(text) as Pointer).toString().slice(0, 512) : 'ONNX Runtime error',
            );
        } finally {
            this.lib.api.freeStatus(status);
        }
    }
}
