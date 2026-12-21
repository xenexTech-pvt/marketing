import { Bot, ChartColumn, Banknote, Users, Route, CalendarDays, Coins, House, Images, Megaphone, MessagesSquare, Palette, Radar, ScrollText, Search, Send, Settings, ShieldCheck, Workflow, type LucideIcon } from 'lucide-react';

/** Product navigation, in order. Brand-scoped items need an active brand; without one they are disabled. */
export type NavItem = { id: string; label: string; icon: LucideIcon; href: (brandId?: string) => string | null };

export const NAV: NavItem[] = [
  { id: 'home', label: 'Home', icon: House, href: (b) => (b ? `/app/b/${b}` : '/app/brands') },
  { id: 'brand', label: 'Brand', icon: Megaphone, href: (b) => (b ? `/app/b/${b}/brand` : null) },
  { id: 'research', label: 'Research', icon: Radar, href: (b) => (b ? `/app/b/${b}/research` : null) },
  { id: 'plan', label: 'Plan', icon: CalendarDays, href: (b) => (b ? `/app/b/${b}/plan` : null) },
  { id: 'studio', label: 'Studio', icon: Palette, href: (b) => (b ? `/app/b/${b}/studio` : null) },
  { id: 'assets', label: 'Assets', icon: Images, href: (b) => (b ? `/app/b/${b}/assets` : null) },
  { id: 'approve', label: 'Approve', icon: ShieldCheck, href: (b) => (b ? `/app/b/${b}/approve` : null) },
  { id: 'publish', label: 'Publish', icon: Send, href: (b) => (b ? `/app/b/${b}/publish` : null) },
  { id: 'inbox', label: 'Inbox', icon: MessagesSquare, href: (b) => (b ? `/app/b/${b}/inbox` : null) },
  { id: 'paid', label: 'Paid media', icon: Banknote, href: (b) => (b ? `/app/b/${b}/paid` : null) },
  { id: 'crm', label: 'CRM', icon: Users, href: (b) => (b ? `/app/b/${b}/crm` : null) },
  { id: 'journeys', label: 'Journeys', icon: Route, href: (b) => (b ? `/app/b/${b}/journeys` : null) },
  { id: 'seo', label: 'SEO and GEO', icon: Search, href: (b) => (b ? `/app/b/${b}/seo` : null) },
  { id: 'results', label: 'Results', icon: ChartColumn, href: (b) => (b ? `/app/b/${b}/results` : null) },
  { id: 'costs', label: 'Cost', icon: Coins, href: (b) => (b ? `/app/b/${b}/costs` : null) },
  { id: 'workflows', label: 'Workflows', icon: Workflow, href: (b) => (b ? `/app/b/${b}/workflows` : null) },
  { id: 'roles', label: 'AI roles', icon: Bot, href: (b) => (b ? `/app/b/${b}/roles` : null) },
  { id: 'audit', label: 'Audit', icon: ScrollText, href: (b) => (b ? `/app/b/${b}/audit` : null) },
  { id: 'settings', label: 'AI setup', icon: Settings, href: (b) => (b ? `/app/b/${b}/settings` : null) },
];
