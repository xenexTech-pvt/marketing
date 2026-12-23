import { Bot, ChartColumn, Banknote, Users, Route, CalendarDays, Coins, House, Images, Megaphone, MessagesSquare, Palette, Radar, ScrollText, Search, Send, Settings, ShieldCheck, Workflow, type LucideIcon } from 'lucide-react';

/** Product navigation: a few items always in view, the rest under More. Brand-scoped items need an active brand; without one they are disabled. */
export type NavItem = { id: string; label: string; icon: LucideIcon; href: (brandId?: string) => string | null; more?: MoreGroup };

/** The headings under More, in order. An item with no `more` is always in view. */
export const MORE_GROUPS = ['Make posts', 'Customers', 'Your brand', 'Setup'] as const;
export type MoreGroup = (typeof MORE_GROUPS)[number];

export const NAV: NavItem[] = [
  { id: 'home', label: 'Home', icon: House, href: (b) => (b ? `/app/b/${b}` : '/app/brands') },
  { id: 'brand', label: 'Brand', icon: Megaphone, href: (b) => (b ? `/app/b/${b}/brand` : null), more: 'Your brand' },
  { id: 'research', label: 'Research', icon: Radar, href: (b) => (b ? `/app/b/${b}/research` : null), more: 'Your brand' },
  { id: 'plan', label: 'Plan', icon: CalendarDays, href: (b) => (b ? `/app/b/${b}/plan` : null), more: 'Make posts' },
  { id: 'studio', label: 'Studio', icon: Palette, href: (b) => (b ? `/app/b/${b}/studio` : null), more: 'Make posts' },
  { id: 'assets', label: 'Assets', icon: Images, href: (b) => (b ? `/app/b/${b}/assets` : null), more: 'Make posts' },
  { id: 'approve', label: 'Approve', icon: ShieldCheck, href: (b) => (b ? `/app/b/${b}/approve` : null), more: 'Make posts' },
  { id: 'publish', label: 'Posts', icon: Send, href: (b) => (b ? `/app/b/${b}/publish` : null) },
  { id: 'inbox', label: 'Messages', icon: MessagesSquare, href: (b) => (b ? `/app/b/${b}/inbox` : null) },
  { id: 'paid', label: 'Paid media', icon: Banknote, href: (b) => (b ? `/app/b/${b}/paid` : null), more: 'Customers' },
  { id: 'crm', label: 'CRM', icon: Users, href: (b) => (b ? `/app/b/${b}/crm` : null), more: 'Customers' },
  { id: 'journeys', label: 'Journeys', icon: Route, href: (b) => (b ? `/app/b/${b}/journeys` : null), more: 'Customers' },
  { id: 'seo', label: 'SEO and GEO', icon: Search, href: (b) => (b ? `/app/b/${b}/seo` : null), more: 'Your brand' },
  { id: 'results', label: 'Results', icon: ChartColumn, href: (b) => (b ? `/app/b/${b}/results` : null) },
  { id: 'costs', label: 'Cost', icon: Coins, href: (b) => (b ? `/app/b/${b}/costs` : null), more: 'Setup' },
  { id: 'workflows', label: 'Workflows', icon: Workflow, href: (b) => (b ? `/app/b/${b}/workflows` : null), more: 'Setup' },
  { id: 'roles', label: 'AI roles', icon: Bot, href: (b) => (b ? `/app/b/${b}/roles` : null), more: 'Setup' },
  { id: 'audit', label: 'Audit', icon: ScrollText, href: (b) => (b ? `/app/b/${b}/audit` : null), more: 'Setup' },
  { id: 'settings', label: 'AI setup', icon: Settings, href: (b) => (b ? `/app/b/${b}/settings` : null), more: 'Setup' },
];
