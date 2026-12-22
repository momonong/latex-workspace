// LaTeX Workspace · 2026-12-20 · Project library, role-aware list and grid.
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import {
  Archive,
  ArchiveRestore,
  FileArchive,
  FilePlus2,
  FileText,
  FileCheck2,
  FolderKanban,
  Layers,
  LayoutGrid,
  List,
  Pencil,
  Search,
  Tag as TagIcon, // i18n-ignore
  Trash2,
  Undo2,
  Users,
  UsersRound,
  X,
} from 'lucide-react'
import type { ProjectSummary, Tag } from '@coltex/shared'
import { ProjectTags, ProjectActions, TagMenuItems, deleteOrLeave, setArchived, setTrashed } from '@/components/project-actions'
import { ProjectCard, ROLE_LABEL } from '@/components/project-card'
import { preference, remember } from '@/components/author-view'
import { groupVersions, versionKey, versionTitle } from '@/components/drafts'
import { PageHeader } from '@/components/shell/app-shell'
import { openImportProject, openNewProject } from '@/components/shell/project-dialogs'
import { TagBadge, deleteTag, openTagDialog } from '@/components/tag-dialog'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Empty, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { UserAvatar } from '@/components/user-avatar'
import { timeAgo } from '@/lib/format'
import { getLocale, intlLocale, plural, t } from '@/lib/i18n'
import { navigate } from '@/lib/router'
import { useTags } from '@/lib/tags'
import { inView, useProjects, type ListView } from './projects-data'

type Filter = 'all' | 'owned' | 'shared'
type Layout = 'grid' | 'list'

const VIEW_KEY = 'coltex.projects.view'

function readLayout(): Layout {
  try {
    return localStorage.getItem(VIEW_KEY) === 'grid' ? 'grid' : 'list'
  } catch {
    return 'list'
  }
}

export function ProjectsPage({ view, userId }: { view: ListView; userId: string }) {
  const { projects, error, reload } = useProjects()
  const tags = useTags()
  const tag = view.kind === 'tag' ? tags?.find(x => x.id === view.tagId) : undefined
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [layout, setLayout] = useState<Layout>(readLayout)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const withFilter = view.kind === 'all' || view.kind === 'tag'

  const [choices, setChoices] = useState<Record<string, string>>({})
  const { shown, groups } = useMemo(() => {
    const q = query.trim().toLowerCase()
    const filtered = (projects ?? []).filter(
      p =>
        inView(p, view) &&
        (!withFilter || filter === 'all' || (filter === 'owned' ? p.role === 'owner' : p.role !== 'owner')) &&
        (!q || versionTitle(p).toLowerCase().includes(q) || p.ownerName.toLowerCase().includes(q)),
    )
    return groupVersions(filtered, group => choices[group] ?? preference(versionKey(userId, group)))
  }, [projects, query, filter, view, withFilter, userId, choices])

  function versionPicker(p: ProjectSummary) {
    if (!p.draft) return null
    const { group, label } = p.draft
    const options = groups.get(group)!
    const zh = getLocale() === 'zh-TW'
    return (
      <div className="relative z-10 mt-1 flex w-fit max-w-full items-center gap-1 text-xs text-(--lw-deep)">
        <Layers className="size-3.5 shrink-0" />
        {options.length === 1 ? <span className="truncate" title={label}>{zh ? '版本 ' : 'Version '}{label}</span> : (
          <select aria-label={(zh ? '選擇版本 · ' : 'Select version · ') + p.name} title={label} value={p.id}
            className="h-7 min-w-0 max-w-full cursor-pointer truncate rounded-md border bg-card px-1 font-medium max-md:h-11"
            onChange={event => {
              const id = event.target.value
              remember(versionKey(userId, group), id)
              setChoices(old => ({ ...old, [group]: id }))
            }}>
            {options.map(v => <option key={v.id} value={v.id}>{zh ? '版本 ' : 'Version '}{v.draft!.label}</option>)}
          </select>
        )}
      </div>
    )
  }

  // Keep only selected projects that are still on screen (after a reload, a search, or a move).
  useEffect(() => {
    setSelected(current => {
      const visible = new Set(shown.map(p => p.id))
      const next = new Set([...current].filter(id => visible.has(id)))
      return next.size === current.size ? current : next
    })
  }, [shown])

  const changeLayout = (v: Layout) => {
    setLayout(v)
    // Only the list has checkboxes; a selection you can't see would be confusing.
    setSelected(new Set())
    try {
      localStorage.setItem(VIEW_KEY, v)
    } catch {
      // Private mode: the choice just isn't remembered.
    }
  }

  const picked = shown.filter(p => selected.has(p.id))
  const { title, empty } = viewText(view, tag)

  return (
    <div className="lw-projects">
      <PageHeader
        title={
          <>
            {tag && <span className="size-3 shrink-0 rounded-full" style={{ background: tag.color }} />}
            {title}
            {projects && <span className="text-sm font-normal text-muted-foreground tabular-nums" aria-live="polite">{shown.length}</span>}
          </>
        }
        actions={
          tag ? (
            <>
              <Button variant="outline" onClick={() => openTagDialog({ tag })}>
                <Pencil /> {t('Edit tag')}
              </Button>
              <Button variant="outline" onClick={() => void deleteTag(tag)}>
                <Trash2 /> {t('Delete tag')}
              </Button>
            </>
          ) : view.kind === 'all' ? (
            <>
              <Button variant="outline" onClick={openImportProject}>
                <FileArchive /> {t('Import')}
              </Button>
              <Button onClick={openNewProject}>
                <FilePlus2 /> {t('New project')}
              </Button>
            </>
          ) : undefined
        }
      />

      {withFilter && (
        <Tabs value={filter} onValueChange={v => setFilter(v as Filter)} className="mb-4 border-b">
          <TabsList variant="line" aria-label={t('Projects')}>
            <TabsTrigger value="all">{t('All')}</TabsTrigger>
            <TabsTrigger value="owned">{t('Owned by me')}</TabsTrigger>
            <TabsTrigger value="shared">{t('Shared')}</TabsTrigger>
          </TabsList>
        </Tabs>
      )}
      <div className="mb-3 flex min-h-9 items-center gap-2">
        {picked.length > 0 ? (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-medium">{plural(picked.length, '{n} selected', '{n} selected')}</span>
            <BulkActions view={view} projects={picked} />
            <Button variant="ghost" size="sm" onClick={() => setSelected(new Set())}>
              <X /> {t('Clear selection')}
            </Button>
          </div>
        ) : (
          <InputGroup className="h-9 max-w-sm min-w-0 bg-card">
            <InputGroupInput
              type="search"
              aria-label={t('Search by name or owner')}
              placeholder={t('Search by name or owner')}
              value={query}
              onChange={e => setQuery(e.target.value)}
            />
            <InputGroupAddon><Search /></InputGroupAddon>
          </InputGroup>
        )}
        <ToggleGroup
          type="single"
          variant="outline"
          value={layout}
          onValueChange={v => v && changeLayout(v as Layout)}
          className="ml-auto shrink-0 bg-card"
        >
          <ToggleGroupItem value="list" aria-label={t('List view')}><List /></ToggleGroupItem>
          <ToggleGroupItem value="grid" aria-label={t('Grid view')}><LayoutGrid /></ToggleGroupItem>
        </ToggleGroup>
      </div>

      {error ? (
        <div role="alert" className="flex flex-wrap items-center gap-3 border-t py-5 text-sm">
          <span className="wrap-anywhere">{error}</span>
          <Button variant="outline" onClick={reload}>{t('Try again')}</Button>
        </div>
      ) : !projects ? (
        <div className="grid gap-2" role="status" aria-label={t('Loading')}>
          {Array.from({ length: 5 }, (_, i) => <Skeleton key={i} className="h-14 rounded-lg" />)}
        </div>
      ) : shown.length === 0 ? (
        <Empty className="rounded-none border-t border-solid py-16 text-muted-foreground">
          <EmptyHeader>
            {empty.icon}
            <EmptyTitle>{query || filter !== 'all' ? t('No matching projects') : empty.title}</EmptyTitle>
          </EmptyHeader>
          {(query || filter !== 'all') && (
            <Button variant="outline" onClick={() => { setQuery(''); setFilter('all') }}>{t('Clear')}</Button>
          )}
        </Empty>
      ) : layout === 'grid' ? (
        <div className="grid grid-cols-1 gap-4 @2xl:grid-cols-2 @5xl:grid-cols-3 @7xl:grid-cols-4">
          {shown.map(project => <ProjectCard key={project.draft?.group ?? project.id} project={project} version={versionPicker(project)} />)}
        </div>
      ) : (
        <ProjectTable projects={shown} tags={tags ?? []} selected={selected} onSelect={setSelected} versionPicker={versionPicker} />
      )}
    </div>
  )
}

function viewText(view: ListView, tag: Tag | undefined): { title: string; empty: { icon: ReactNode; title: string } } {
  switch (view.kind) {
    case 'shared':
      return { title: t('Shared with me'), empty: { icon: <UsersRound />, title: t('Nothing shared with you yet') } }
    case 'archived':
      return { title: t('Archived'), empty: { icon: <Archive />, title: t('Nothing archived') } }
    case 'trash':
      return { title: t('Trash'), empty: { icon: <Trash2 />, title: t('The trash is empty') } }
    case 'tag':
      return { title: tag?.name ?? t('Tag'), empty: { icon: <TagIcon />, title: t('No projects with this tag') } }
    default:
      return { title: t('Projects'), empty: { icon: <FolderKanban />, title: t('No projects yet') } }
  }
}

/** Actions for the selected projects; what's offered depends on where they are. */
function BulkActions({ view, projects }: { view: ListView; projects: ProjectSummary[] }) {
  const tagsMenu = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm">
          <TagIcon /> {t('Tags')}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-80 w-52 overflow-y-auto">
        <TagMenuItems projects={projects} />
      </DropdownMenuContent>
    </DropdownMenu>
  )
  if (view.kind === 'trash') {
    const owned = projects.some(p => p.role === 'owner')
    return (
      <>
        <Button variant="outline" size="sm" onClick={() => void setTrashed(projects, false)}>
          <Undo2 /> {t('Restore')}
        </Button>
        {projects.every(p => p.role === 'owner' || p.role === 'editor') && (
          <Button variant="destructive" size="sm" onClick={() => void deleteOrLeave(projects)}>
            <Trash2 /> {owned ? t('Delete forever') : t('Leave')}
          </Button>
        )}
      </>
    )
  }
  const archived = view.kind === 'archived'
  return (
    <>
      <Button variant="outline" size="sm" onClick={() => void setArchived(projects, !archived)}>
        {archived ? <ArchiveRestore /> : <Archive />} {archived ? t('Unarchive') : t('Archive')}
      </Button>
      <Button variant="outline" size="sm" onClick={() => void setTrashed(projects, true)}>
        <Trash2 /> {t('Move to trash')}
      </Button>
      {tagsMenu}
    </>
  )
}

function ProjectTable({
  projects,
  versionPicker,
  tags,
  selected,
  onSelect,
}: {
  projects: ProjectSummary[]
  versionPicker: (project: ProjectSummary) => ReactNode
  tags: Tag[]
  selected: Set<string>
  onSelect: (next: Set<string>) => void
}) {
  const all = projects.length > 0 && projects.every(p => selected.has(p.id))
  const some = !all && projects.some(p => selected.has(p.id))
  const toggle = (id: string, on: boolean) => {
    const next = new Set(selected)
    if (on) next.add(id)
    else next.delete(id)
    onSelect(next)
  }
  // Allocate columns against the available sheet width. On small screens keep
  // the role beside the title, so readers can distinguish proofs from drafts.
  return (
    <Table className="table-fixed">
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead className="w-10">
            <Checkbox
              checked={all ? true : some ? 'indeterminate' : false}
              onCheckedChange={v => onSelect(v === true ? new Set(projects.map(p => p.id)) : new Set())}
              aria-label={t('Select all')}
            />
          </TableHead>
          <TableHead>{t('Project name')}</TableHead>
          <TableHead className="w-[19%] @max-2xl:hidden">{t('Owner')}</TableHead>
          <TableHead className="w-36 @max-xl:hidden">{t('Access')}</TableHead>
          <TableHead className="w-[18%] @max-4xl:hidden">{t('Tags')}</TableHead>
          <TableHead className="w-32 text-right @max-xl:hidden">{t('Last edited')}</TableHead>
          <TableHead className="w-12 max-md:w-16"><span className="sr-only">{t('Project actions')}</span></TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {projects.map(p => {
          const projectTags = tags.filter(tag => p.tagIds.includes(tag.id))
          const isSelected = selected.has(p.id)
          const author = p.role === 'owner' || p.role === 'editor'
          return (
            <TableRow
              key={p.draft?.group ?? p.id}
              onClick={event => {
                if (!(event.target as Element).closest('a,button,select')) navigate(`/project/${p.id}`)
              }}
              data-state={isSelected ? 'selected' : undefined}
              className="group cursor-pointer hover:bg-muted/60"
            >
              <TableCell onClick={e => e.stopPropagation()}>
                <Checkbox checked={isSelected} onCheckedChange={v => toggle(p.id, v === true)} aria-label={t('Select {name}', { name: versionTitle(p) })} />
              </TableCell>
              <TableCell>
                <div className="flex items-center gap-3">
                  <span className="shrink-0 text-(--lw-deep) @max-md:hidden" aria-hidden>
                    {author ? <FileText size={21} strokeWidth={1.5} /> : <FileCheck2 size={21} strokeWidth={1.5} />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <a href={`#/project/${p.id}`} className="lw-project-title block truncate" title={p.name}>{p.name}</a>
                    {versionPicker(p)}
                    <div className="truncate text-xs text-muted-foreground">
                      <span className="@xl:hidden">{t(ROLE_LABEL[p.role])} · {timeAgo(p.updatedAt)}</span>
                      {author ? (
                        <span className="@max-xl:hidden">{p.rootFile}</span>
                      ) : (
                        <span className="@max-xl:hidden @2xl:hidden">{p.ownerName}</span>
                      )}
                    </div>
                    {projectTags.length > 0 && (
                      <div className="mt-1 flex flex-wrap gap-1 @4xl:hidden">
                        {projectTags.map(tag => <TagBadge key={tag.id} tag={tag} />)}
                      </div>
                    )}
                  </div>
                </div>
              </TableCell>
              <TableCell className="@max-2xl:hidden">
                <div className="flex items-center gap-2">
                  <UserAvatar id={p.ownerId} name={p.ownerName} className="size-6 text-xs" />
                  <span className="truncate text-sm">{p.role === 'owner' ? t('You') : p.ownerName}</span>
                </div>
              </TableCell>
              <TableCell className="@max-xl:hidden">
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  {t(ROLE_LABEL[p.role])}
                  {p.memberCount > 1 && <span className="flex items-center gap-1 tabular-nums"><Users className="size-3.5" /> {p.memberCount}</span>}
                </div>
              </TableCell>
              <TableCell className="@max-4xl:hidden" onClick={e => e.stopPropagation()}>
                <ProjectTags project={p} />
              </TableCell>
              <TableCell className="text-right text-xs whitespace-nowrap text-muted-foreground tabular-nums @max-xl:hidden" title={new Date(p.updatedAt).toLocaleString(intlLocale())}>
                {timeAgo(p.updatedAt)}
              </TableCell>
              <TableCell onClick={e => e.stopPropagation()}>
                <ProjectActions project={p} />
              </TableCell>
            </TableRow>
          )
        })}
      </TableBody>
    </Table>
  )
}
