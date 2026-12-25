/** Staged disk-guard row settings using the shared Plugins form model. */
import { type SettingsFieldState, type SettingsFormActions, type SettingsFormScope, type SettingsFormShell } from '@deepseek-ai/dsh-client-ui-primitives/client';
import type { SnapshotStore } from '@deepseek-ai/dsh-client-store';
/** The volatile fields of the disk-guard row's Config. */
export interface DiskGuardSettings {
    guardWrite?: boolean;
    guardShell?: boolean;
    guardDelete?: boolean;
    deleteAllowTemp?: boolean;
    deleteAllowRoots?: string;
    draftDir?: string;
    tempDir?: string;
    extraAllowed?: string;
    healthEveryDays?: number;
    healthMinMB?: number;
    trashDir?: string;
    trashRetentionDays?: number;
}
/** Current drafts and the shared form status. */
export interface DiskGuardFormState extends SettingsFormShell {
    guardWrite: SettingsFieldState;
    guardShell: SettingsFieldState;
    guardDelete: SettingsFieldState;
    deleteAllowTemp: SettingsFieldState;
    deleteAllowRoots: SettingsFieldState;
    draftDir: SettingsFieldState;
    tempDir: SettingsFieldState;
    extraAllowed: SettingsFieldState;
    healthEveryDays: SettingsFieldState;
    healthMinMB: SettingsFieldState;
    trashDir: SettingsFieldState;
    trashRetentionDays: SettingsFieldState;
}
/** Registration-side form observable and edit callbacks. */
export interface DiskGuardFormInjected extends SettingsFormActions {
    hooks: {
        diskGuardForm: SnapshotStore<DiskGuardFormState>;
    };
}
/** Stages every disk-guard field until the reader saves the form. */
export declare class DiskGuardForm {
    private readonly form;
    private readonly state;
    /** @param scope - Host-backed configuration form of the disk-guard row. */
    constructor(scope: SettingsFormScope<DiskGuardSettings>);
    /**
     * Build the registration face for the row page.
     * @returns draft observable and shared edit/save actions.
     */
    inject(): DiskGuardFormInjected;
    /** Release the accepted-value subscription. */
    dispose(): void;
}
//# sourceMappingURL=disk-guard-form.d.ts.map