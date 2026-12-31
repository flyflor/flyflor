import { join } from 'node:path';
import { writeFile } from 'node:fs/promises';
import type { Mock } from '../mock';

// Only the local mock provider owns this scenario, never a real chat session.
export async function demo(fixture: Mock) {
    await fixture.configure({
        context: { triggerRatio: 0.1, targetRatio: 0.06, toolResultLimit: 4096, archiveThreshold: 4096 },
        summarizer: { model: 'compact' },
    });
    for (const [file, bytes] of [
        ['long', 16000],
        ['brief', 1700],
        ['archive', 28000],
    ] as const) {
        const unit = file + ' sample ';
        await writeFile(join(fixture.cwd, file + '.txt'), unit.repeat(Math.ceil(bytes / unit.length)).slice(0, bytes), {
            flag: 'wx',
        });
    }
    const read = process.platform === 'win32' ? 'type ' : 'cat ';
    const cwd = process.platform === 'win32' ? 'cd' : 'pwd';
    const waiting = ['核对项目规则', '检查程序入口', '梳理事件协议', '检查上下文管理', '验证任务分配', '整理测试结果'];
    const tasks = ['核对超出摘要窗口的记录', '归档早期工具输出'];
    fixture.handler = (input) => {
        // The interactive demo must not keep a second unbounded transcript in the mock.
        fixture.calls.length = 0;
        const system = input.messages[0]?.content;
        if (!input.tools?.length) return fixture.answer('已核对当前项目，保留目录、调用结果和剩余工作。');
        if (input.tools.length === 1) {
            const subject = input.messages[1]?.content ?? '';
            const recent = input.messages.at(-1);
            if (subject === tasks[0] || subject === tasks[1]) {
                const archive = subject === tasks[1];
                if (recent?.role === 'user') {
                    const file = archive ? 'archive.txt' : 'long.txt';
                    return fixture.tool('exec', { command: read + file }, 'first');
                }
                if (recent?.tool_call_id === 'first')
                    return fixture.tool('exec', { command: read + 'brief.txt' }, 'brief');
                if (recent?.tool_call_id === 'brief') return fixture.tool('exec', { command: cwd }, 'last');
                const first = input.messages.find((m) => m.tool_call_id === 'first');
                if (archive && first && JSON.parse(first.content).artifact)
                    return fixture.answer('首组输出已归档，后续记录仍可读取。');
                if (
                    !archive &&
                    first?.content.includes('long sample') &&
                    input.messages.some((m) => m.role === 'user' && m.content.includes('historySummary'))
                )
                    return fixture.answer('首组原文保留，第二组已生成摘要。');
                return fixture.answer('未观察到预期的压缩结果，请检查执行记录。');
            }
            if (subject.startsWith('等待取消') || waiting.slice(1).includes(subject)) return fixture.streamPending();
            if (input.messages.at(-1)?.role === 'tool') return fixture.answer(subject + '已完成。独立目录检查通过。');
            return fixture.tool('exec', { command: cwd }, 'inspect');
        }
        const last = input.messages.at(-1);
        if (last?.role === 'user') {
            if (last.content === '并行压缩测试') return fixture.tool('cluster', { tasks }, 'compression');
            if (last.content === '并行进度测试') return fixture.tool('cluster', { tasks: waiting }, 'progress');
            if (last.content === '并行取消测试')
                return fixture.tool(
                    'cluster',
                    { tasks: Array.from({ length: 6 }, (_, i) => '等待取消 ' + (i + 1)) },
                    'children',
                );
            if (last.content.includes('取消测试')) return fixture.streamPending();
            if (last.content.includes('失败测试')) return fixture.stream(['部分输出'], false);
            if (last.content.includes('并行') || last.content.includes('子任务'))
                return fixture.tool('cluster', { tasks: ['检查项目结构', '核对事件协议', '分析测试覆盖'] }, 'children');
            return fixture.tool('exec', { command: process.platform === 'win32' ? 'dir /b' : 'ls -1A' }, 'list');
        }
        if (last?.tool_call_id === 'compression') {
            const results = JSON.parse(last.content) as { summary: string; error?: string }[];
            return fixture.stream([
                '两个子任务的上下文分别处理。\n\n',
                ...results.map((entry, index) => index + 1 + '. ' + (entry.error ?? entry.summary) + '\n'),
                '\n展开执行过程可核对命令、压缩与归档。输入 `/context` 查看用量。',
            ]);
        }
        if (last?.tool_call_id === 'children')
            return fixture.stream([
                '三个子任务已并行完成。\n\n',
                '| 子任务 | 状态 |\n| --- | --- |\n| 项目结构 | 已完成 |\n| 事件协议 | 已完成 |\n| 测试覆盖 | 已完成 |\n\n',
                '展开执行过程可以查看每个子任务的命令和输出。',
            ]);
        if (!system) throw new Error('Missing system prompt');
        return fixture.stream([
            '当前是 **本地演示会话**。',
            '我在隔离目录中执行了文件列表命令。\n\n',
            '输入“并行压缩测试”查看分支摘要与归档，或输入“并行取消测试”后按停止。',
        ]);
    };
}
