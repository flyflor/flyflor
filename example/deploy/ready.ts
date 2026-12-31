import { dlopen, FFIType } from 'bun:ffi';

// Notify after both the provider and the final listener are ready, never on process spawn.
export function ready() {
    if (!process.env.NOTIFY_SOCKET) return;
    const library = dlopen('libsystemd.so.0', {
        sd_notify: { args: [FFIType.i32, FFIType.ptr], returns: FFIType.i32 },
    });
    try {
        if (library.symbols.sd_notify(1, Buffer.from('READY=1\0')) <= 0)
            throw new Error('Could not notify the service manager');
    } finally {
        library.close();
    }
}
