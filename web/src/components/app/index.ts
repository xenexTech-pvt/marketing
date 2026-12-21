// The shared product components (docs/structure.md section 5). Modules use these and do not restyle them.
export { Shell } from './shell';
export { PageHeader } from './page-header';
export { StateBlock, type ViewState } from './state-block';
export { StatusBadge } from './status-badge';
export { MoneyText } from './money-text';
export { SourceQuote } from './source-quote';
export { CostConfirm } from './cost-confirm';
export { RunProgress, type Run, type RunState } from './run-progress';
export { BrandScope, useBrand, useBrandId, useBrands } from './brand-scope';
export { Async, MutationError, viewStateOf } from './async';
export { useAct } from './use-act';
export { CopyButton } from './copy-button';
export { ModuleTabs } from './module-tabs';
export { Time } from './time';
export { BackLink } from './back-link';
export { WeekNav } from './week-nav';
export { LiveStatus } from './live-status';
export { AccessDenied, Can, ReadOnlyNote, NeedsRole, WriteScope, useCan, useMe, useRole, ROLE_LABEL, type Role } from './access';
