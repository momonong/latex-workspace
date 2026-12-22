// LaTeX Workspace · 2026-12-23 · Only group versions that are already in this user's view.
import type { ProjectMeta, ProjectSummary } from '@coltex/shared'

export function versionTitle(project: Pick<ProjectMeta, 'name' | 'draft'>) {
  return project.draft ? project.name + ' · ' + project.draft.label : project.name
}

export const versionKey = (userId: string, group: string) => 'latex:author:' + userId + ':version:' + group

export function groupVersions(projects: ProjectSummary[], preference: (group: string) => string | null) {
  const groups = new Map<string, ProjectSummary[]>()
  const shown: ProjectSummary[] = []
  for (const project of projects) {
    const group = project.draft?.group
    if (!group) {
      shown.push(project)
      continue
    }
    const versions = groups.get(group)
    if (versions) versions.push(project)
    else {
      groups.set(group, [project])
      shown.push(project)
    }
  }
  // Keep the original ordering of projects even when an older version is selected.
  const selected = shown.map(project => {
    if (!project.draft) return project
    const versions = groups.get(project.draft.group)!
    const preferred = preference(project.draft.group)
    versions.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    return versions.find(v => v.id === preferred) ?? project
  })
  return { shown: selected, groups }
}

export function nextLabel(versions: ProjectSummary[]) {
  const names = new Set(versions.map(p => (p.draft?.label ?? 'A').toUpperCase()))
  for (let i = 1; ; i++) {
    const label = i < 26 ? String.fromCharCode(65 + i) : String(i + 1)
    if (!names.has(label)) return label
  }
}
