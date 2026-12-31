export type Passage = {
  before: string
  after: string
  line: number
  otherLine: number
  kind: 'same' | 'insert' | 'delete' | 'replace'
  reason: 'syntax' | 'ambiguous' | 'size' | 'unsupported' | null
}
export type Comparison = {
  files: { path: string; status: 'same' | 'changed' | 'target-only' | 'source-only'; text: boolean }[]
  path: string | null
  targetHash: string | null
  sourceHash: string | null
  rows: Passage[]
  canApply: boolean
}

export type Choice = { version: number; index: number; passage: Passage }
type Group = { original?: Passage; choices: (Choice | undefined)[] }

// Pairwise row indices are local to the server response. Insertions don't
// consume an original paragraph. Never pair unrelated new passages by position.
export function alignComparisons(results: Comparison[]): Group[] | null {
  if (!results.length || results.some(r => r.path !== results[0]!.path || r.targetHash !== results[0]!.targetHash)) return null
  const groups: Group[] = []
  const insertions = new Map<number, Group[]>()
  for (const [version, result] of results.entries()) {
    let cursor = 0
    for (const [index, passage] of result.rows.entries()) {
      const choice = { version, index, passage }
      if (passage.kind === 'insert') {
        const at = insertions.get(cursor) ?? []
        const group: Group = { choices: [] }
        group.choices[version] = choice
        at.push(group)
        insertions.set(cursor, at)
        continue
      }
      if (!version) groups.push({ original: passage, choices: [] })
      const group = groups[cursor++]
      if (!group || group.original?.before !== passage.before || group.original.line !== passage.line) return null
      group.choices[version] = choice
    }
    if (cursor !== groups.length) return null
  }
  const aligned: Group[] = []
  for (const [i, group] of groups.entries()) aligned.push(...insertions.get(i) ?? [], group)
  return aligned.concat(insertions.get(groups.length) ?? [])
}

export const changedGroup = (group: Group) => group.choices.some(c => c && c.passage.kind !== 'same')

export function adoptionRequest(result: Comparison, other: string, row: number) {
  const { path, targetHash, sourceHash, canApply, rows } = result
  const passage = rows[row]
  if (!canApply || !path || !targetHash || !sourceHash || !passage || passage.kind === 'same' || passage.reason !== null) return null
  return { path, other, targetHash, sourceHash, row }
}
