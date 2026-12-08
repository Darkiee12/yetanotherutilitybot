/* tslint:disable */
/* eslint-disable */

export function commit_draft(history_bytes: Uint8Array | number[], draft_bytes: Uint8Array | number[], req_json: string): Uint8Array;

export function create_gist(req_json: string): Uint8Array;

export function fork_gist(history_bytes: Uint8Array | number[], req_json: string): Uint8Array;

export function inspect_advance_view(history_bytes: Uint8Array | number[]): Uint8Array;

export function inspect_blame(history_bytes: Uint8Array | number[]): Uint8Array;

export function inspect_commit(history_bytes: Uint8Array | number[], req_json: string): Uint8Array;

export function inspect_diff(history_bytes: Uint8Array | number[], draft_bytes: Uint8Array | number[]): Uint8Array;

export function inspect_log(history_bytes: Uint8Array | number[], req_json: string): Uint8Array;

export function inspect_metadata(history_bytes: Uint8Array | number[], req_json: string): Uint8Array;

export function prepare_draft(history_bytes: Uint8Array | number[], req_json: string): Uint8Array;

export function read_draft_for_modal(draft_bytes: Uint8Array | number[]): Uint8Array;

export function read_head_for_modal(history_bytes: Uint8Array | number[]): Uint8Array;

export function render_public_card(history_bytes: Uint8Array | number[], req_json: string): Uint8Array;

export function update_settings(history_bytes: Uint8Array | number[], req_json: string): Uint8Array;

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly commit_draft: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => void;
    readonly create_gist: (a: number, b: number, c: number) => void;
    readonly fork_gist: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly inspect_advance_view: (a: number, b: number, c: number) => void;
    readonly inspect_blame: (a: number, b: number, c: number) => void;
    readonly inspect_commit: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly inspect_diff: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly inspect_log: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly inspect_metadata: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly prepare_draft: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly read_draft_for_modal: (a: number, b: number, c: number) => void;
    readonly read_head_for_modal: (a: number, b: number, c: number) => void;
    readonly render_public_card: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly update_settings: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly __wbindgen_externrefs: WebAssembly.Table;
    readonly __wbindgen_add_to_stack_pointer: (a: number) => number;
    readonly __wbindgen_export: (a: number, b: number) => number;
    readonly __wbindgen_export2: (a: number, b: number, c: number) => void;
    readonly __wbindgen_export3: (a: number, b: number, c: number, d: number) => number;
    readonly __wbindgen_start: () => void;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;

/**
 * Instantiates the given `module`, which can either be bytes or
 * a precompiled `WebAssembly.Module`.
 *
 * @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
 *
 * @returns {InitOutput}
 */
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
 * If `module_or_path` is {RequestInfo} or {URL}, makes a request and
 * for everything else, calls `WebAssembly.instantiate` directly.
 *
 * @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
 *
 * @returns {Promise<InitOutput>}
 */
export default function __wbg_init (module_or_path?: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;
