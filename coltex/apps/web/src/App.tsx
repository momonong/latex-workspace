// LaTeX Workspace · 2026-12-20
import { Suspense, lazy, useEffect, useRef, useState, type ReactNode } from 'react'
import { ConfirmHost } from '@/components/confirm'
import { ConvertDialogHost } from '@/components/ConvertDialog'
import { CopyProjectDialogHost, RenameProjectDialogHost } from '@/components/shell/project-dialogs'
import { PublishTemplateDialogHost } from '@/components/publish-template-dialog'
import { WordExportDialogHost } from '@/components/word-export-dialog'
import { WorkspaceGuide } from '@/components/WorkspaceGuide'
import { AppShell } from '@/components/shell/app-shell'
import { Toaster } from '@/components/ui/sonner'
import { TooltipProvider } from '@/components/ui/tooltip'
import { Spinner } from '@/components/ui/spinner'
import { NotificationsPage } from '@/pages/notifications'
import { ProjectsPage } from '@/pages/projects'
import { isSettingsRoute } from '@/pages/settings/nav'
import { AcceptInvitePage } from './components/auth/AcceptInvitePage.tsx'
import { LoginPage } from './components/auth/LoginPage.tsx'
import { SetupPage } from './components/auth/SetupPage.tsx'
import { UNAUTHORIZED_EVENT, api, request } from './lib/api.ts'
import { authClient, type SessionUser } from './lib/auth.ts'
import { hasSavedLocale, resolveLocale, setLocale, useLocale } from './lib/i18n.ts'
import { useNotificationStream } from './lib/notifications.ts'
import { navigate, useHashRoute } from './lib/router.ts'
import { useAccountTheme } from './lib/theme.ts'
import { loadAvatarHues } from './lib/avatar-colors.ts'

// Heavy parts load on demand: the editor (CodeMirror, pdf.js) and the admin pages (charts).
const EditorPage = lazy(() => import('./components/EditorPage.tsx').then(m => ({ default: m.EditorPage })))
const HelpPage = lazy(() => import('./pages/help/help-page.tsx').then(m => ({ default: m.HelpPage })))
const PdfWindowPage = lazy(() => import('./components/PdfWindowPage.tsx').then(m => ({ default: m.PdfWindowPage })))
const AdminInvitesPage = lazy(() => import('@/pages/admin/invites').then(m => ({ default: m.AdminInvitesPage })))
const AdminOverviewPage = lazy(() => import('@/pages/admin/overview').then(m => ({ default: m.AdminOverviewPage })))
const AdminBackupsPage = lazy(() => import('@/pages/admin/backups').then(m => ({ default: m.AdminBackupsPage })))
const AdminSignInsPage = lazy(() => import('@/pages/admin/sign-ins').then(m => ({ default: m.AdminSignInsPage })))
const AdminUsersPage = lazy(() => import('@/pages/admin/users').then(m => ({ default: m.AdminUsersPage })))
const AccountSettingsPage = lazy(() => import('@/pages/settings/account').then(m => ({ default: m.AccountSettingsPage })))
const AppearanceSettingsPage = lazy(() => import('@/pages/settings/appearance').then(m => ({ default: m.AppearanceSettingsPage })))
const AgentSettingsPage = lazy(() => import('@/pages/settings/agent-settings'))
const AgentConsentPage = lazy(() => import('@/pages/settings/agent-consent'))
const GroupsSettingsPage = lazy(() => import('@/pages/settings/groups').then(m => ({ default: m.GroupsSettingsPage })))

function Loading() {
  return (
    <div className="flex h-full items-center justify-center text-muted-foreground">
      <Spinner className="size-6" />
    </div>
  )
}

function consolePage(route: string, user: SessionUser): ReactNode {
  // Keyed by route, so search, filters and selection start fresh in each view.
  if (route === '/shared') return <ProjectsPage userId={user.id} key={route} view={{ kind: 'shared' }} />
  if (route === '/archived') return <ProjectsPage userId={user.id} key={route} view={{ kind: 'archived' }} />
  if (route === '/trash') return <ProjectsPage userId={user.id} key={route} view={{ kind: 'trash' }} />
  if (route === '/notifications') return <NotificationsPage />
  const tag = route.match(/^\/tag\/([\w-]+)$/)
  if (tag) return <ProjectsPage userId={user.id} key={route} view={{ kind: 'tag', tagId: tag[1]! }} />
  // Settings: personal pages for everyone; the administration pages live here too, for admins.
  // Their navigation replaces the sidebar's (see AppShell).
  if (isSettingsRoute(route, user)) return settingsPage(route, user)
  if (route.startsWith('/help/ai')) return <HelpPage route="/help" user={user} />
  if (route === '/help' || route.startsWith('/help/')) return <HelpPage route={route} user={user} />
  // The dashboard: every project (`#/projects` too, for old links).
  return <ProjectsPage userId={user.id} key="all" view={{ kind: 'all' }} />
}

function settingsPage(route: string, user: SessionUser): ReactNode {
  if (route === '/settings/appearance') return <AppearanceSettingsPage />
  if (route === '/settings/connect-ai') return <AgentSettingsPage key={user.id} />
  if (route === '/settings/groups') return <GroupsSettingsPage user={user} />
  if (user.role === 'admin' || user.role === 'manager') {
    if (route === '/admin/invites') return <AdminInvitesPage user={user} />
    if (user.role === 'admin' && route === '/admin/users') return <AdminUsersPage user={user} />
  }
  if (user.role === 'admin') {
    if (route === '/admin') return <AdminOverviewPage />
    if (route === '/admin/backups') return <AdminBackupsPage />
    if (route === '/admin/sign-ins') return <AdminSignInsPage />
  }
  return <AccountSettingsPage user={user} />
}

const GuestPage = lazy(() => import('./proof/GuestPage.tsx'))
const ProofPage = lazy(() => import('./proof/ProofPage.tsx'))

function ProjectEntry({id, user, pdf}: {id:string; user:SessionUser; pdf:boolean}) {
  const [mode,setMode] = useState<'edit'|'proof'|'unavailable'>()
  const locale = useLocale()
  useEffect(() => {
    let live = true
    request<{role:string}>('/api/proof/'+id+'/role').then(({role})=>{
      if (live) setMode(role==='owner'||role==='editor'?'edit':'proof')
    },()=>{if(live) setMode('unavailable')})
    return ()=>{ live=false }
  },[id])
  if (!mode) return <Loading />
  if (mode==='unavailable') return <div className="grid h-full place-items-center"><a href="#/" className="underline">{locale==='zh-TW'?'無法開啟專案，返回清單':'Project unavailable. Return to projects'}</a></div>
  if (mode==='proof') return <ProofPage user={user} id={id} />
  return pdf ? <PdfWindowPage projectId={id} /> : <EditorPage projectId={id} user={user} />
}

function Routes() {
  const route = useHashRoute()
  if (route.startsWith('/guest/')) return <Suspense fallback={<Loading />}>
    <GuestPage key={route} path={route.slice('/guest/'.length)}/>
  </Suspense>
  return <AccountRoutes route={route}/>
}

function AccountRoutes({route}:{route:string}) {
  const session = authClient.useSession()
  const [guideOpen, setGuideOpen] = useState(false)
  const [needsSetup, setNeedsSetup] = useState<boolean>()
  const sessionLoaded = useRef(false)
  useNotificationStream(session.data?.user.id)
  // Signed in: their account's theme; otherwise the default.
  useAccountTheme(session.isPending ? undefined : (session.data?.user.id ?? null))
  const userId = session.data?.user.id
  useEffect(() => {
    if (userId) void loadAvatarHues()
  }, [userId])

  useEffect(() => {
    api.setupStatus().then(
      s => {
        // Setting up a new instance: the language it was installed in, unless this browser chose one.
        if (s.needsSetup && s.language && !hasSavedLocale()) void setLocale(resolveLocale(s.language))
        setNeedsSetup(s.needsSetup)
      },
      () => setNeedsSetup(false),
    )
  }, [])

  // An API call came back 401 (expired or revoked session): re-check the session.
  useEffect(() => {
    const onUnauthorized = () => void session.refetch()
    window.addEventListener(UNAUTHORIZED_EVENT, onUnauthorized)
    return () => window.removeEventListener(UNAUTHORIZED_EVENT, onUnauthorized)
  }, [session])

  const agentRequest = route.match(/^\/connect-ai\/([\w-]+)$/)
  // Only successful account creation starts the tour. Existing sessions and guest links bypass it.
  const signedIn = (registered = false) => {
    setGuideOpen(registered)
    if (!agentRequest && route !== '/settings/connect-ai' && !/^\/(?:project|proof)\//.test(route)) navigate('/')
    void session.refetch()
  }

  // Only the first load waits: a refetch while signed out (each sign-in attempt makes one) must
  // not unmount the sign-in form, which would lose its second step.
  if (!session.isPending) sessionLoaded.current = true
  if (needsSetup === undefined || !sessionLoaded.current) return null

  if (needsSetup) {
    return (
      <SetupPage
        onDone={() => {
          setNeedsSetup(false)
          signedIn(true)
        }}
      />
    )
  }

  const invite = route.match(/^\/invite\/([\w-]+)/)
  const user = session.data?.user
  if (invite && !user) return <AcceptInvitePage token={invite[1]!} onDone={() => signedIn(true)} />
  if (!user) return <LoginPage onSignedIn={() => signedIn()} />

  if (agentRequest) {
    return <Suspense fallback={<Loading />}>
      <AgentConsentPage key={user.id + ':' + route} requestId={agentRequest[1]!} user={user} />
    </Suspense>
  }

  const withGuide = (children: ReactNode) => (
    <WorkspaceGuide open={guideOpen} onOpenChange={setGuideOpen}>{children}</WorkspaceGuide>
  )
  const project = route.match(/^\/(proof|project)\/([\w-]+)/)
  if (project) {
    const id = project[2]!
    const key = user.id + ':' + id
    return withGuide(
      <Suspense fallback={<Loading />}>
        {project[1] === 'proof' ? <ProofPage key={key} id={id} user={user} /> :
          <ProjectEntry key={key} id={id} user={user} pdf={route.endsWith('/pdf')} />}
      </Suspense>
    )
  }
  // Console pages are matched without their query (`#/admin/sign-ins?user=…`); a page that takes one reads it itself.
  const page = route.split('?')[0]!
  return withGuide(
    <AppShell user={user} route={page}>
      <Suspense fallback={<Loading />}>{consolePage(page, user)}</Suspense>
    </AppShell>
  )
}

export function App() {
  // Switching the language remounts the app, so every label is rendered again.
  const locale = useLocale()
  return (
    <TooltipProvider delayDuration={300} key={locale}>
      <Routes />
      <Toaster position="bottom-right" richColors closeButton />
      <ConfirmHost />
      <ConvertDialogHost />
      <CopyProjectDialogHost />
      <RenameProjectDialogHost />
      <PublishTemplateDialogHost />
      <WordExportDialogHost />
    </TooltipProvider>
  )
}
