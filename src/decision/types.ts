export interface Question {
    type: 'choice' | 'score' | 'noul';
    state: string;
    question: string;
    options?: string[];
}
export interface Advice {
    index: number;
    choice: string | null;
    options: string[];
    probabilities: number[];
    uncertain: boolean;
}
export interface Layout {
    head: string;
    pair: string;
    noul: [string, string];
}
export interface Settings {
    runtime: string;
    graph: string;
    tokenizer: string;
    settings: string;
    threads: number;
    maxTokens: number;
    threshold: number;
    layout: Layout;
    architecture: 'marker' | 'pair';
    temperature: [number, number, number];
    calibration?: Record<string, number>;
}
export type Job =
    | { kind: 'load'; settings: Settings }
    | { kind: 'infer'; questions: Question[]; cancel: SharedArrayBuffer }
    | { kind: 'unload' };
export type Reply = { ok: true; result?: Advice[] } | { ok: false; error: string };
