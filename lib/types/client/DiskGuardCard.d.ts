import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client';
import type { DiskGuardFormInjected } from './disk-guard-form.ts';
import type { NS } from './locales.ts';
/** Props the renderer binds for the disk-guard row page. */
export type DiskGuardCardProps = PropsRuntime<'plugins.row.config'> & PropsLocale<typeof NS> & InjectFace<DiskGuardFormInjected>;
/**
 * Render the disk-guard row's configuration: four switches and the path, size,
 * and retention limits. The summary view names the page.
 * @param props - the Plugins page view, the staged form, and its actions.
 * @returns the row page's form, or the summary line.
 */
export declare function DiskGuardCard(props: DiskGuardCardProps): string | import("react").JSX.Element;
//# sourceMappingURL=DiskGuardCard.d.ts.map