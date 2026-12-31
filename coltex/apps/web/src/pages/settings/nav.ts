// LaTeX Workspace · 2026-12-20
import {
  CircleUserRound,
  DatabaseBackup,
  History,
  LayoutDashboard,
  MailPlus,
  Palette,
  Plug,
  UserRoundCog,
  UsersRound,
  type LucideIcon,
} from 'lucide-react'
import { getLocale, t, tk } from '@/lib/i18n'

export type SettingsItem = { icon: LucideIcon; title: string; href: string; route: string }

export const PERSONAL: SettingsItem[] = [
  { icon: CircleUserRound, title: tk('Account'), href: '#/settings', route: '/settings' },
  { icon: Palette, title: tk('Appearance'), href: '#/settings/appearance', route: '/settings/appearance' },
  {
    icon: Plug, route: '/settings/connect-ai', href: '#/settings/connect-ai',
    get title() { return getLocale() === 'zh-TW' ? '連接我的 AI' : 'Connect my AI' },
  },
  { icon: UsersRound, title: tk('Groups'), href: '#/settings/groups', route: '/settings/groups' },
]

/** Only people who have the AI agent see its skills page (Settings → AI is for everyone: MCP agents bring their own model). */
export const AI_ROUTES = new Set(['/settings/skills'])

/** The personal pages someone sees (the AI ones only with AI access). */
export function personalItems(aiAvailable: boolean | undefined): SettingsItem[] {
  return aiAvailable ? PERSONAL : PERSONAL.filter(i => !AI_ROUTES.has(i.route))
}

/** Instance administration; only the system administrator sees (and can open) all of these. */
export const ADMIN: SettingsItem[] = [
  { icon: LayoutDashboard, title: tk('Overview'), href: '#/admin', route: '/admin' },
  { icon: UserRoundCog, title: tk('Manage users'), href: '#/admin/users', route: '/admin/users' },
  { icon: History, title: tk('Sign-ins'), href: '#/admin/sign-ins', route: '/admin/sign-ins' },
  { icon: MailPlus, title: tk('Invitations'), href: '#/admin/invites', route: '/admin/invites' },
  { icon: DatabaseBackup, title: tk('Storage & backups'), href: '#/admin/backups', route: '/admin/backups' },
]

/** The pages admins (team leaders) share with the system administrator: only their invitations. */
const TEAM_ROUTES = new Set(['/admin/invites'])

/** The administration pages someone can open: all for the system administrator, the team's for admins. */
export function adminItems(user: { role?: string | null }): SettingsItem[] {
  if (user.role === 'admin') return ADMIN
  if (user.role === 'manager') return ADMIN.filter(i => TEAM_ROUTES.has(i.route))
  return []
}

/** Administration routes count only for those who may open them; everyone else gets the dashboard there. */
export function isSettingsRoute(route: string, user: { role?: string | null }): boolean {
  return route.startsWith('/settings') || adminItems(user).some(i => i.route === route)
}

/** Unknown settings routes show the account page, so its item is the active one then. */
export function settingsItemActive(item: SettingsItem, route: string): boolean {
  const known = [...PERSONAL, ...ADMIN].some(i => i.route === route)
  return known ? item.route === route : item.route === '/settings'
}

/** The page's title, for the breadcrumb. */
export function settingsTitle(route: string): string {
  return t([...PERSONAL, ...ADMIN].find(i => i.route === route)?.title ?? 'Account')
}
