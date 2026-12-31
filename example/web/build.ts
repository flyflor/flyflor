import { join, basename } from 'node:path';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { parse, compileScript, compileStyleAsync } from '@vue/compiler-sfc';

export async function build(directory = join(import.meta.dir, '../../dist/web')) {
    const styles = new Map<string, string>();
    const plugin: Bun.BunPlugin = {
        name: 'vue',
        setup(builder) {
            builder.onLoad({ filter: /\.vue$/ }, async ({ path }) => {
                const source = await readFile(path, 'utf8');
                const filename = basename(path);
                const { descriptor, errors } = parse(source, { filename });
                if (errors.length) throw new AggregateError(errors, filename);
                if (
                    !descriptor.scriptSetup ||
                    descriptor.scriptSetup.lang !== 'ts' ||
                    descriptor.script ||
                    !descriptor.template ||
                    !descriptor.styles.length ||
                    descriptor.styles.some((s) => !s.scoped || s.lang !== 'scss')
                )
                    throw new Error('Expected TypeScript setup and scoped SCSS in ' + filename);
                const id = 'data-v-' + new Bun.CryptoHasher('sha256').update(filename).digest('hex').slice(0, 10);
                const script = compileScript(descriptor, {
                    id,
                    inlineTemplate: true,
                    genDefaultAs: 'component',
                    isProd: true,
                });
                const rules = [];
                for (const style of descriptor.styles) {
                    const result = await compileStyleAsync({
                        source: style.content,
                        filename: path,
                        id,
                        scoped: true,
                        preprocessLang: 'scss',
                        isProd: true,
                    });
                    if (result.errors.length) throw new AggregateError(result.errors, filename);
                    rules.push(result.code);
                }
                styles.set(filename, rules.join('\n'));
                return {
                    loader: 'ts',
                    contents: script.content + '\ncomponent.__scopeId="' + id + '";export default component;',
                };
            });
        },
    };
    await mkdir(directory, { recursive: true });
    for (const entry of ['login', 'main']) {
        styles.clear();
        const bundle = await Bun.build({
            entrypoints: [join(import.meta.dir, entry + '.ts')],
            target: 'browser',
            plugins: [plugin],
            minify: true,
            define: {
                'process.env.NODE_ENV': '"production"',
                __VUE_OPTIONS_API__: 'false',
                __VUE_PROD_DEVTOOLS__: 'false',
                __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: 'false',
            },
        });
        if (!bundle.success) throw new AggregateError(bundle.logs, 'Vue build failed');
        if (bundle.outputs.length !== 1 || !styles.size) throw new Error('Unexpected Vue output');
        await Bun.write(join(directory, entry + '.js'), bundle.outputs[0]!);
        await writeFile(
            join(directory, entry + '.css'),
            [...styles.keys()]
                .sort()
                .map((file) => styles.get(file))
                .join('\n'),
        );
        const page = await readFile(join(import.meta.dir, 'page.html'), 'utf8');
        await writeFile(
            join(directory, entry + '.html'),
            page.replaceAll('{{entry}}', entry).replace('{{title}}', entry === 'login' ? '登录' : '新对话'),
        );
    }
}
if (import.meta.main) await build();
