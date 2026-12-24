/**
 * Checkup bookkeeping: when the last hidden-directory health check ran and
 * when the model was last reminded that one is due. Stored in the DSH home's
 * `state` category so it follows `$DSH_HOME`.
 * @module @deepseek-ai/dsh-disk-guard/state
 */
/** Milliseconds in one day. */
export declare const DAY_MS = 86400000;
/** Persisted checkup timestamp; zero means "never". */
export interface CheckupState {
    /** Epoch milliseconds of the last successful health tool run. */
    lastHealthAt: number;
}
/** Whether a health checkup is due. */
export interface CheckupVerdict {
    /** The configured interval has elapsed since the last health run. */
    due: boolean;
    /** Days elapsed since the last health run; zero when none ran yet. */
    days: number;
}
/**
 * Absolute path of the checkup state file.
 * @returns the state file under `$DSH_HOME/state/disk-guard/`.
 */
export declare function stateFile(): string;
/**
 * Read the checkup state, cached for a minute per state file.
 * @returns the current state; a missing or unreadable file reads as never.
 */
export declare function readState(): CheckupState;
/**
 * Merge a patch into the checkup state and persist it.
 * @param patch - fields to update.
 */
export declare function writeState(patch: Partial<CheckupState>): void;
/**
 * Decide whether a health checkup is due.
 * @param now - current epoch milliseconds.
 * @param everyDays - configured interval in days.
 * @returns the due verdict and the elapsed days.
 */
export declare function checkupDue(now: number, everyDays: number): CheckupVerdict;
//# sourceMappingURL=state.d.ts.map