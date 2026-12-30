// LaTeX Workspace · 2026-12-20 · Shared workspace navigation and source access.
import { Fragment, useId, type ReactNode } from 'react'
import {
  Archive,
  ArrowLeft,
  Bell,
  BookOpen,
  Files,
  ChevronsUpDown,
  LogOut,
  MoreHorizontal,
  Pencil,
  Plus,
  Settings,
  Trash2,
  UsersRound,
  type LucideIcon,
} from 'lucide-react'
import { GuideButton } from '@/components/WorkspaceGuide'
import { Logo, LogoMark, SourceLink } from '@/components/brand'
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from '@/components/ui/breadcrumb'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Separator } from '@/components/ui/separator'
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupAction,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarRail,
  SidebarTrigger,
  useSidebar,
} from '@/components/ui/sidebar'
import { UserAvatar } from '@/components/user-avatar'
import { authClient, type SessionUser } from '@/lib/auth'
import { t, tk } from '@/lib/i18n'
import { useUnreadNotifications } from '@/lib/notifications'
import { navigate } from '@/lib/router'
import { adminItems, isSettingsRoute, personalItems, settingsItemActive, settingsTitle, type SettingsItem } from '@/pages/settings/nav'
import { helpSection, helpSections, helpTitle, isHelpRoute } from '@/pages/help/nav'
import { useTags } from '@/lib/tags'
import { forgetTheme } from '@/lib/theme'
import { inView, useProjects } from '@/pages/projects-data'
import { TagDialogHost, deleteTag, openTagDialog } from '@/components/tag-dialog'
import { ProjectDialogs } from './project-dialogs'
import { ROLE_NAME } from '@/lib/roles'
import { cn } from '@/lib/utils'
import '@/pages/projects.css'

type NavItem = { icon: LucideIcon; title: string; href: string; match: (route: string) => boolean; unread?: boolean }

// The same navigation for everyone; settings (and administration, for admins) open from the user menu.
const WORKSPACE: NavItem[] = [
  // The workspace is the list of all projects (user's decision: one page, not two).
  { icon: Files, title: tk('Workspace'), href: '#/', match: r => r === '/' || r === '/projects' },
  { icon: Bell, title: tk('Notifications'), href: '#/notifications', match: r => r === '/notifications', unread: true },
  { icon: UsersRound, title: tk('Shared with me'), href: '#/shared', match: r => r === '/shared' },
  { icon: Archive, title: tk('Archived'), href: '#/archived', match: r => r === '/archived' },
  { icon: Trash2, title: tk('Trash'), href: '#/trash', match: r => r === '/trash' },
]

/** Breadcrumb trail for a route. */
function crumbs(route: string, user: SessionUser): { label: string; href?: string }[] {
  if (isSettingsRoute(route, user)) {
    return [{ label: t('Settings'), href: '#/settings' }, { label: settingsTitle(route) }]
  }
  if (isHelpRoute(route)) return [{ label: t('Help documentation'), href: '#/help' }, { label: helpTitle(route, user) }]
  if (route.startsWith('/tag/')) return [{ label: t('Workspace'), href: '#/' }, { label: t('Tags') }]
  const item = WORKSPACE.find(i => i.match(route))
  if (!item || item.href === '#/') return [{ label: t('Workspace') }]
  return [{ label: t('Workspace'), href: '#/' }, { label: t(item.title) }]
}

async function signOut() {
  await authClient.signOut()
  forgetTheme()
  // A full reload clears every page's state (and avoids pages refetching with a dead session).
  window.location.assign('/')
}

/** The user's tags, as filters of the project list (only they see them). */
function TagsGroup({ route }: { route: string }) {
  const tags = useTags()
  const { projects } = useProjects()
  // The same count as the tag's page shows (archived and trashed projects aren't in it).
  const count = (tagId: string) => projects?.filter(p => inView(p, { kind: 'tag', tagId })).length ?? 0
  return (
    <SidebarGroup>
      <SidebarGroupLabel>{t('Tags')}</SidebarGroupLabel>
      <SidebarGroupAction title={t('New tag')} onClick={() => openTagDialog()}>
        <Plus /> <span className="sr-only">{t('New tag')}</span>
      </SidebarGroupAction>
      <SidebarMenu>
        {tags?.map(tag => (
          <SidebarMenuItem key={tag.id}>
            <SidebarMenuButton asChild isActive={route === `/tag/${tag.id}`}>
              <a href={`#/tag/${tag.id}`}>
                <span className="flex size-4 shrink-0 items-center justify-center">
                  <span className="size-2.5 rounded-full" style={{ background: tag.color }} />
                </span>
                <span>{tag.name}</span>
              </a>
            </SidebarMenuButton>
            {/* The actions button takes the count's place whenever it shows (hover,
                focus, its menu open, and always on narrow screens). */}
            <SidebarMenuBadge className="group-focus-within/menu-item:opacity-0 group-hover/menu-item:opacity-0 group-has-[[aria-expanded=true]]/menu-item:opacity-0 max-md:hidden">{count(tag.id) || ''}</SidebarMenuBadge>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <SidebarMenuAction showOnHover aria-label={t('Tag actions')}>
                  <MoreHorizontal />
                </SidebarMenuAction>
              </DropdownMenuTrigger>
              <DropdownMenuContent side="right" align="start">
                <DropdownMenuItem onSelect={() => openTagDialog({ tag })}>
                  <Pencil /> {t('Edit tag')}
                </DropdownMenuItem>
                <DropdownMenuItem variant="destructive" onSelect={() => void deleteTag(tag)}>
                  <Trash2 /> {t('Delete tag')}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </SidebarMenuItem>
        ))}
      </SidebarMenu>
    </SidebarGroup>
  )
}

function SettingsGroup({ label, items, route }: { label: string; items: SettingsItem[]; route: string }) {
  const labelId = useId()
  return (
    <SidebarGroup>
      <SidebarGroupLabel asChild className="mb-1 gap-3 font-semibold tracking-wide after:h-px after:flex-1 after:bg-current/25">
        <h2 id={labelId}>{label}</h2>
      </SidebarGroupLabel>
      <SidebarMenu aria-labelledby={labelId}>
        {items.map(item => {
          const active = settingsItemActive(item, route)
          return (
            <SidebarMenuItem key={item.href}>
              <SidebarMenuButton asChild isActive={active}>
                <a href={item.href} aria-current={active ? 'page' : undefined}>
                  <item.icon aria-hidden="true" />
                  <span>{t(item.title)}</span>
                </a>
              </SidebarMenuButton>
            </SidebarMenuItem>
          )
        })}
      </SidebarMenu>
    </SidebarGroup>
  )
}

/** The sidebar while settings are open: a way back, the personal pages, and (for admins) administration. */
function SettingsNav({ user, route }: { user: SessionUser; route: string }) {
  const personal = personalItems(false).filter(i => i.route !== '/settings/ai')
  const administration = adminItems(user).filter(i => !i.route.startsWith('/admin/ai'))
  return (
    <>
      <SidebarGroup>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton asChild className="text-muted-foreground">
              <a href="#/">
                <ArrowLeft />
                <span>{t('Back to workspace')}</span>
              </a>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarGroup>
      <SettingsGroup label={t('Personal')} items={personal} route={route} />
      {administration.length > 0 && <SettingsGroup label={t('Administration')} items={administration} route={route} />}
    </>
  )
}

/** The sidebar while the help is open: a way back and the sections. */
function HelpNav({ user, route }: { user: SessionUser; route: string }) {
  const current = helpSection(route, user)
  return (
    <>
      <SidebarGroup>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton asChild className="text-muted-foreground">
              <a href="#/">
                <ArrowLeft />
                <span>{t('Back to workspace')}</span>
              </a>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarGroup>
      <SidebarGroup>
        <SidebarGroupLabel>{t('Help documentation')}</SidebarGroupLabel>
        <SidebarMenu>
          {helpSections(user).filter(section => section.id !== 'ai').map(section => (
            <SidebarMenuItem key={section.id}>
              <SidebarMenuButton asChild isActive={section.id === current.id}>
                <a href={`#/help/${section.id}`}>
                  <span>{t(section.title)}</span>
                </a>
              </SidebarMenuButton>
            </SidebarMenuItem>
          ))}
        </SidebarMenu>
      </SidebarGroup>
    </>
  )
}

function AppSidebar({ user, route }: { user: SessionUser; route: string }) {
  const inSettings = isSettingsRoute(route, user)
  const inHelp = isHelpRoute(route)
  const unread = useUnreadNotifications()
  const { isMobile, setOpenMobile } = useSidebar()
  return (
    <Sidebar collapsible="offcanvas">
      <SidebarHeader className="lw-nav-head" onClick={() => isMobile && setOpenMobile(false)}>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton size="lg" asChild>
              <a href="#/">
                <Logo />
              </a>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent
        className="lw-navigation overflow-x-hidden"
        onClick={event => {
          if (isMobile && (event.target as Element).closest('a[href]')) setOpenMobile(false)
        }}
      >
        {/* Settings take over the sidebar instead of opening a second column of navigation. */}
        {inSettings ? (
          <SettingsNav user={user} route={route} />
        ) : inHelp ? (
          <HelpNav user={user} route={route} />
        ) : (
          <>
            <SidebarGroup>
              <SidebarMenu>
                {WORKSPACE.map(item => (
                  <SidebarMenuItem key={item.href}>
                    <SidebarMenuButton asChild isActive={item.match(route)}>
                      <a href={item.href}>
                        <item.icon aria-hidden />
                        <span>{t(item.title)}</span>
                      </a>
                    </SidebarMenuButton>
                    {item.unread && unread > 0 && (
                      <SidebarMenuBadge className="rounded-full bg-primary px-1.5 text-primary-foreground peer-hover/menu-button:text-primary-foreground peer-data-active/menu-button:text-primary-foreground">
                        {unread > 99 ? '99+' : unread}
                      </SidebarMenuBadge>
                    )}
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </SidebarGroup>
            <TagsGroup route={route} />
          </>
        )}
      </SidebarContent>
      <SidebarFooter className="min-w-0">
        <SidebarMenu>
          <SidebarMenuItem>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <SidebarMenuButton size="lg" className="data-[state=open]:bg-sidebar-accent">
                  <UserAvatar id={user.id} name={user.name} className="rounded-lg" />
                  <span className="grid min-w-0 flex-1 text-left text-sm leading-tight">
                    <span className="truncate font-medium">{user.name}</span>
                    <span className="truncate text-xs text-muted-foreground">@{user.username}</span>
                  </span>
                  <ChevronsUpDown className="ml-auto size-4" />
                </SidebarMenuButton>
              </DropdownMenuTrigger>
              <DropdownMenuContent side="top" align="start" className="w-(--radix-dropdown-menu-trigger-width) min-w-56">
                <DropdownMenuLabel className="font-normal">
                  <div className="flex items-center gap-2">
                    <UserAvatar id={user.id} name={user.name} className="rounded-lg" />
                    <div className="grid text-sm leading-tight">
                      <span className="font-medium">{user.name}</span>
                      <span className="text-xs text-muted-foreground">{t(ROLE_NAME[user.role ?? 'user'] ?? 'Member')}</span>
                    </div>
                  </div>
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => { setOpenMobile(false); navigate('/settings') }}>
                  <Settings /> {t('Settings')}
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => { setOpenMobile(false); navigate('/help') }}>
                  <BookOpen /> {t('Help documentation')}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => void signOut()}>
                  <LogOut /> {t('Sign out')}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  )
}

/** The console layout: sidebar, top bar, and the current page. */
export function AppShell({ user, route, children }: { user: SessionUser; route: string; children: ReactNode }) {
  const trail = crumbs(route, user)

  return (
    <SidebarProvider className="lw-shell h-full min-h-0">
      <AppSidebar user={user} route={route} />
      <SidebarInset className="min-h-0 min-w-0 overflow-hidden bg-transparent">
        <header className="lw-shell-header flex h-12 shrink-0 items-center gap-2 px-4">
          <SidebarTrigger className="-ml-2 max-md:size-11" />
          <LogoMark size={24} className="md:hidden" />
          <Separator orientation="vertical" className="mr-1 max-md:hidden data-vertical:self-center data-[orientation=vertical]:h-4" />
          <Breadcrumb>
            <BreadcrumbList>
              {trail.map((c, i) => (
                <Fragment key={c.label}>
                  {i > 0 && <BreadcrumbSeparator />}
                  <BreadcrumbItem>
                    {c.href && i < trail.length - 1 ? <BreadcrumbLink href={c.href}>{c.label}</BreadcrumbLink> : <BreadcrumbPage>{c.label}</BreadcrumbPage>}
                  </BreadcrumbItem>
                </Fragment>
              ))}
            </BreadcrumbList>
          </Breadcrumb>
          <div className="ml-auto flex shrink-0 items-center gap-1 md:gap-3">
            <GuideButton />
            <SourceLink />
          </div>
        </header>
        <div key={route} className="lw-sheet min-h-0 flex-1 overflow-y-auto">
          <div className="w-full px-4 py-6 md:px-6">
            {children}
          </div>
        </div>
      </SidebarInset>
      <ProjectDialogs />
      <TagDialogHost />
    </SidebarProvider>
  )
}

/** Title row at the top of a console page. */
/**
 * A page's title and its actions. Settings and administration pages pass
 * no title (the sidebar and the breadcrumb already name them; user's
 * decision 2026-10-23), only their actions, which then sit on the right.
 */
export function PageHeader({ title, description, actions }: { title?: ReactNode; description?: ReactNode; actions?: ReactNode }) {
  if (!title && !actions) return null
  return (
    <div className={cn('mb-6 flex flex-wrap items-end gap-4', title ? 'justify-between' : 'justify-end')}>
      {title && (
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
          {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
        </div>
      )}
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  )
}
