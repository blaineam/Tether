/* tslint:disable */
/* eslint-disable */

/**
 * A live shot (one arrow/bullet). Step it at exactly `dt()` per call.
 */
export class Shooter {
    free(): void;
    [Symbol.dispose](): void;
    constructor(g: string, station_json: string, end: number, shot: number, seed: string);
    restore(b: Uint8Array | number[]): boolean;
    shot_json(): string | undefined;
    snapshot(): Uint8Array;
    state_hash(): string;
    /**
     * action: 0 none, 1 begin, 2 release. Returns true once the shot has fired.
     */
    step(aim_x: number, aim_y: number, action: number, aid: number): boolean;
    /**
     * Render state: stage, power/hold, sway offset (sight), aim lag position.
     */
    view_json(): string;
}

/**
 * Current station for the match (null when the round is over).
 */
export function current_station_json(g: string, match_json: string): string;

export function dt(): number;

/**
 * Sight marks for the 2D scope: Pinline pins / Ridgeshot holdover hashes. `dy` is the vertical offset
 * from the crosshair (meters on the target plane at `distance_m`, + = up) at which the mark for each
 * yardage sits, so putting the mark for the station's distance on the target lands the shot there.
 */
export function marks_json(g: string, distance_m: number): string;

/**
 * JS-safe neutral view of a match (seed as string, shots as plain objects).
 */
export function match_view_json(g: string, match_json: string): string;

export function new_match_json(g: string, id: string, format: string, mode: string, seed: string, name1: string, name2: string, solo: boolean): string;

export function payload_decode(g: string, s: string): string;

export function payload_encode(g: string, match_json: string): string;

export function record_shot_json(g: string, match_json: string, shot_json: string): string;

/**
 * Replay a recorded run-length script; returns the Shot JSON (or null) plus hash.
 */
export function run_script_json(g: string, station_json: string, end: number, shot: number, seed: string, script_json: string): string;

export function shot_seed(range_seed: string, end: number, shot: number, slot_two: boolean, shots_per_end: number): string;

export function start_shoot_off_json(g: string, match_json: string): string;

export function stations_json(g: string, match_json: string): string;

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly __wbg_shooter_free: (a: number, b: number) => void;
    readonly current_station_json: (a: number, b: number, c: number, d: number) => [number, number, number, number];
    readonly dt: () => number;
    readonly marks_json: (a: number, b: number, c: number) => [number, number, number, number];
    readonly match_view_json: (a: number, b: number, c: number, d: number) => [number, number, number, number];
    readonly new_match_json: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number, k: number, l: number, m: number, n: number, o: number) => [number, number, number, number];
    readonly payload_decode: (a: number, b: number, c: number, d: number) => [number, number, number, number];
    readonly payload_encode: (a: number, b: number, c: number, d: number) => [number, number, number, number];
    readonly record_shot_json: (a: number, b: number, c: number, d: number, e: number, f: number) => [number, number, number, number];
    readonly run_script_json: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number) => [number, number, number, number];
    readonly shooter_new: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number) => [number, number, number];
    readonly shooter_restore: (a: number, b: number, c: number) => number;
    readonly shooter_shot_json: (a: number) => [number, number];
    readonly shooter_snapshot: (a: number) => [number, number];
    readonly shooter_state_hash: (a: number) => [number, number];
    readonly shooter_step: (a: number, b: number, c: number, d: number, e: number) => number;
    readonly shooter_view_json: (a: number) => [number, number];
    readonly shot_seed: (a: number, b: number, c: number, d: number, e: number, f: number) => [number, number, number, number];
    readonly start_shoot_off_json: (a: number, b: number, c: number, d: number) => [number, number, number, number];
    readonly stations_json: (a: number, b: number, c: number, d: number) => [number, number, number, number];
    readonly __wbindgen_externrefs: WebAssembly.Table;
    readonly __wbindgen_malloc: (a: number, b: number) => number;
    readonly __wbindgen_realloc: (a: number, b: number, c: number, d: number) => number;
    readonly __wbindgen_free: (a: number, b: number, c: number) => void;
    readonly __externref_table_dealloc: (a: number) => void;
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
