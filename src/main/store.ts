import Store from 'electron-store'

export interface OpenWindowEntry {
  profileId: string
  workspaceId: string
}

export interface WorkspaceBounds {
  x: number
  y: number
  width: number
  height: number
  maximized?: boolean
}

/** A workspace's frecency: `score` decays by half every
 *  WORKSPACE_USE_HALF_LIFE_MS from `at`, and each use adds 1. */
export interface WorkspaceUse {
  score: number
  at: number
}

const WORKSPACE_USE_HALF_LIFE_MS = 7 * 24 * 60 * 60 * 1000

const store = new Store<{
  state: unknown
  openWorkspaceIds: string[]
  openWindows: OpenWindowEntry[]
  workspaceBounds: Record<string, WorkspaceBounds>
  lastUsedWorkspaceByProfile: Record<string, string>
  workspaceUsage: Record<string, WorkspaceUse>
}>({
  name: 'vimperium-state',
  defaults: {
    state: null,
    openWorkspaceIds: [] as string[],
    openWindows: [] as OpenWindowEntry[],
    workspaceBounds: {} as Record<string, WorkspaceBounds>,
    lastUsedWorkspaceByProfile: {} as Record<string, string>,
    workspaceUsage: {} as Record<string, WorkspaceUse>,
  }
})

export function loadState(): unknown {
  return store.get('state')
}

export function saveState(state: unknown): void {
  store.set('state', state)
}

export function loadOpenWorkspaceIds(): string[] {
  return (store.get('openWorkspaceIds') as string[]) || []
}

export function saveOpenWorkspaceIds(ids: string[]): void {
  store.set('openWorkspaceIds', ids)
}

export function loadOpenWindows(): OpenWindowEntry[] {
  return (store.get('openWindows') as OpenWindowEntry[]) || []
}

export function saveOpenWindows(entries: OpenWindowEntry[]): void {
  store.set('openWindows', entries)
}

export function loadLastUsedWorkspace(profileId: string): string | null {
  if (!profileId) return null
  const all = (store.get('lastUsedWorkspaceByProfile') as Record<string, string>) || {}
  return all[profileId] ?? null
}

export function saveLastUsedWorkspace(profileId: string, workspaceId: string): void {
  if (!profileId || !workspaceId) return
  const all = (store.get('lastUsedWorkspaceByProfile') as Record<string, string>) || {}
  // Focus events repeat for the same window; skip the disk write when unchanged.
  if (all[profileId] === workspaceId) return
  all[profileId] = workspaceId
  store.set('lastUsedWorkspaceByProfile', all)
}

function decayedScore(use: WorkspaceUse, now: number): number {
  return use.score * Math.pow(0.5, Math.max(0, now - use.at) / WORKSPACE_USE_HALF_LIFE_MS)
}

/** One use of the workspace: its window opened, or focused coming from
 *  another workspace's (the caller filters refocusing the same window). */
export function recordWorkspaceUse(workspaceId: string): void {
  if (!workspaceId) return
  const now = Date.now()
  const all = (store.get('workspaceUsage') as Record<string, WorkspaceUse>) || {}
  const prev = all[workspaceId]
  all[workspaceId] = { score: (prev ? decayedScore(prev, now) : 0) + 1, at: now }
  store.set('workspaceUsage', all)
}

/** Every used workspace's score as of now; Search Everything's Recent
 *  order (renderer components/SearchPage.tsx). */
export function loadWorkspaceUsage(): Record<string, number> {
  const now = Date.now()
  const all = (store.get('workspaceUsage') as Record<string, WorkspaceUse>) || {}
  const out: Record<string, number> = {}
  for (const [id, use] of Object.entries(all)) out[id] = decayedScore(use, now)
  return out
}

export function loadWorkspaceBounds(workspaceId: string): WorkspaceBounds | null {
  if (!workspaceId) return null
  const all = (store.get('workspaceBounds') as Record<string, WorkspaceBounds>) || {}
  return all[workspaceId] ?? null
}

export function saveWorkspaceBounds(workspaceId: string, bounds: WorkspaceBounds): void {
  if (!workspaceId) return
  const all = (store.get('workspaceBounds') as Record<string, WorkspaceBounds>) || {}
  all[workspaceId] = bounds
  store.set('workspaceBounds', all)
}
