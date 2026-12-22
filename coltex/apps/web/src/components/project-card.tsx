// LaTeX Workspace · 2026-12-20 · Project covers with role-aware information.
import { Users } from 'lucide-react'
import type { ReactNode } from 'react'
import { versionTitle } from './drafts'
import type { ProjectSummary } from '@coltex/shared'
import { UserAvatar } from '@/components/user-avatar'
import { timeAgo } from '@/lib/format'
import { plural, t, tk } from '@/lib/i18n'
import { ProjectActions, ProjectTags } from './project-actions'

export const ENGINE_LABEL = { pdflatex: 'pdfLaTeX', xelatex: 'XeLaTeX', lualatex: 'LuaLaTeX' } as const
export const ROLE_LABEL = { owner: tk('Owner'), editor: tk('Can edit'), reviewer: tk('Can review'), viewer: tk('Can view') } as const

export function ProjectCard({ project, version }: { project: ProjectSummary; version?: ReactNode }) {
  const author = project.role === 'owner' || project.role === 'editor'
  return (
    <article className="group relative flex min-w-0 flex-col gap-3 rounded-lg border p-4 transition-colors hover:border-(--lw-deep)">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-(--lw-deep)">{t(ROLE_LABEL[project.role])}</span>
        <div className="relative z-10 -mt-1 -mr-1"><ProjectActions project={project} /></div>
      </div>
      <a href={`#/project/${project.id}`} className="flex-1 after:absolute after:inset-0" aria-label={t('Open {name}', { name: versionTitle(project) })}>
        <h2 className="line-clamp-2 font-serif text-xl leading-snug wrap-anywhere" title={project.name}>{project.name}</h2>
        {author && (
          <p className="mt-1 truncate text-xs text-muted-foreground">
            {project.rootFile}{project.engine !== 'auto' && ` · ${ENGINE_LABEL[project.engine]}`}
          </p>
        )}
      </a>
      {version}
      <ProjectTags project={project} className="relative z-10 -ml-1 self-start max-md:min-h-11" />
      <div className="flex items-center gap-2 border-t pt-3 text-xs text-muted-foreground">
        <UserAvatar id={project.ownerId} name={project.ownerName} className="size-6 text-xs" />
        <span className="truncate">{project.role === 'owner' ? t('You') : project.ownerName}</span>
        <span aria-hidden>·</span>
        <span className="shrink-0 tabular-nums">{timeAgo(project.updatedAt)}</span>
        {project.memberCount > 1 && (
          <span className="ml-auto flex items-center gap-1" title={plural(project.memberCount, '{n} person has access', '{n} people have access')}>
            <Users className="size-3.5" /> {project.memberCount}
          </span>
        )}
      </div>
    </article>
  )
}
