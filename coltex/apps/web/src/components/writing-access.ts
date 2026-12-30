// The server rechecks access and reserves the cost atomically before calling OpenAI.
export type WritingAccess = {
  owner: boolean
  projectEnabled: boolean
  allowed: boolean
  budgetCents: number
  remainingCents: number
  usedCents: number
  heldCents: number
  available: boolean
  expiresAt: string | null
  model: string | null
}

export function grantActive(access: WritingAccess, now: number) {
  return access.available === true && typeof access.model === 'string' && !!access.model.trim() &&
    typeof access.expiresAt === 'string' && Date.parse(access.expiresAt) > now
}

export function maySend(access: WritingAccess, now: number) {
  return grantActive(access, now) && access.projectEnabled === true && access.allowed === true &&
    Number.isSafeInteger(access.remainingCents) && access.remainingCents > 0 &&
    Number.isSafeInteger(access.budgetCents) && access.remainingCents <= access.budgetCents &&
    Number.isSafeInteger(access.usedCents) && access.usedCents >= 0 &&
    Number.isSafeInteger(access.heldCents) && access.heldCents >= 0
}

// Network errors and duplicate IDs can represent a request that already reached the provider.
export function outcomeUnknown(status?: number) {
  return !status || status < 400 || status >= 500 || status === 408 || status === 409
}
