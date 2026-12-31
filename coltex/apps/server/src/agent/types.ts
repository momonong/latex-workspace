import type { z } from 'zod'
import type { ProjectMeta } from '@coltex/shared'
import type { Deps } from '../deps.ts'

export type Mode = 'read' | 'suggest' | 'fork' | 'edit'
export type Grant = { id: string; userId: string; mode: Mode; templates: boolean }
export type Scope = { id: string; name: string; label: string; role: 'owner' | 'editor'; editable: boolean }

export type AgentContext = {
  deps: Deps
  userId: string
  grantId: string
  project: ProjectMeta
  role: 'owner' | 'editor'
  authorizeNew: (id: string) => Promise<void>
  resolve: (id: string) => Promise<ProjectMeta>
  recheck: () => Promise<void>
}
export type AgentTool = {
  name: string
  description: string
  input: z.ZodObject
  access: 'read' | 'write' | 'suggest' | 'fork' | 'templates' | 'convert' | 'global'
  run: (ctx: AgentContext, args: any) => Promise<unknown>
}
