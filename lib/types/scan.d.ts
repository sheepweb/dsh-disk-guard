/**
 * Three read-only scans: sweep candidates for the end-of-task cleanup, the
 * hidden-directory health check, and the duplicate-tool-cache inspection.
 * Nothing here deletes; callers hand chosen paths to `trash.ts`.
 * @module @deepseek-ai/dsh-disk-guard/scan
 */
/** Sweep candidate kinds. */
export declare const SWEEP_KINDS: readonly ["draft", "caches", "logs"];
/** One sweep candidate kind. */
export type SweepKind = (typeof SWEEP_KINDS)[number];
/** Health check scopes: the project, the home directory, the DSH home, or all of them. */
export declare const HEALTH_SCOPES: readonly ["project", "home", "app", "all"];
/** One health check scope. */
export type HealthScope = (typeof HEALTH_SCOPES)[number];
/** One sweep candidate. */
export interface SweepItem {
    path: string;
    label: string;
    kind: string;
    /** Whether the whole item can be cleared without asking per file. */
    safe: boolean;
    bytes: number;
    files: number;
}
/** Result of a sweep scan. */
export interface SweepResult {
    items: SweepItem[];
    totalBytes: number;
    draftDir: string | null;
    truncated: boolean;
}
/** Options for {@link scanSweep}. */
export interface SweepOptions {
    include?: readonly string[] | undefined;
    draftName?: string | undefined;
    budgetMs?: number | undefined;
}
/** One health check entry. */
export interface HealthEntry {
    path: string;
    label: string;
    note: string;
    bytes: number;
    partial: boolean;
}
/** Result of a health scan. */
export interface HealthResult {
    entries: HealthEntry[];
    totalBytes: number;
    scanned: number;
    truncated: boolean;
    trash: {
        root: string;
        bytes: number;
        text: string;
    };
    minSizeMB: number;
}
/** Options for {@link scanHealth}. */
export interface HealthOptions {
    projectRoot?: string | null | undefined;
    scope?: string | undefined;
    top?: number | undefined;
    minSizeMB?: number | undefined;
    budgetMs?: number | undefined;
    trashRoot?: string | undefined;
}
/** One dependency directory found under the project root. */
export interface DepDuplicate {
    path: string;
    name: string;
    relative: string;
    bytes: number;
}
/** One shared cache location. */
export interface SharedLocation {
    key: string;
    path: string;
    bytes: number;
    exists: boolean;
}
/** Result of the dependency scan. */
export interface DepsResult {
    locations: SharedLocation[];
    duplicates: DepDuplicate[];
    nodeModules: DepDuplicate[];
    venvs: DepDuplicate[];
    suggestions: string[];
    totalDuplicateBytes: number;
}
/** Options for {@link scanDeps}. */
export interface DepsOptions {
    projectRoot?: string | null | undefined;
    budgetMs?: number | undefined;
}
/**
 * Scan a project for cleanup candidates: the draft folder, whitelisted cache
 * directories, and stray log or temp files. Candidates whose real location
 * escapes the project through a symbolic link are never listed.
 * @param projectRoot - absolute project root.
 * @param options - kinds to include, draft folder name, and scan budget.
 * @returns the candidates, largest first.
 */
export declare function scanSweep(projectRoot: string, options?: SweepOptions): Promise<SweepResult>;
/**
 * List the largest hidden directories for a human to review. Never deletes.
 * @param options - scope, thresholds, top count, budget, and trash root.
 * @returns the sorted entries within the top count.
 */
export declare function scanHealth(options?: HealthOptions): Promise<HealthResult>;
/**
 * Measure shared caches and duplicate dependency directories under the project.
 * @param options - project root and scan budget.
 * @returns measurements and concrete consolidation suggestions.
 */
export declare function scanDeps(options?: DepsOptions): Promise<DepsResult>;
//# sourceMappingURL=scan.d.ts.map