// LaTeX Workspace · 2026-12-20. UTF-16 offsets into a single, unmodified prose run.
import type { ProjectRole } from './index.ts'
export type ProofPart = { text: string; segment?: number; symbol?: 'math' | 'reference' | 'object' | 'figure' | 'table' }
export type ProofBlock = { kind: 'title' | 'section' | 'subsection' | 'p' | 'abstract'; parts: ProofPart[] }
export type ProofTarget =
  | { kind: 'prose'; segment: number; from: number; to: number; quote: string }
  | { kind: 'text' | 'region'; page: number; quote: string; rects: [number, number, number, number][] }
export type ProofEvent = { actor: string; name: string; at: string; action: string; message?: string }
export type ProofNote = {
  id: string
  target: ProofTarget
  replacement?: string
  state: 'open' | 'check' | 'applying' | 'accepted' | 'rejected' | 'withdrawn' | 'resolved'
  events: ProofEvent[]
}
export type ProofEdition = { id: string; at: string; number: number; name: string; digest: string }
export type ProofView = {
  name: string; role: ProjectRole; editions: ProofEdition[]
  edition?: ProofEdition; blocks: ProofBlock[]; notes: ProofNote[]
}
