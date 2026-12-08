// A profile's colour: the one picked in its dialog (Toolbar.tsx), else one
// by its place in the list. Shown in Search Everything and the profile menu.

import { GROUP_COLORS } from '../store/app-store'
import type { Profile } from '../store/types'

/** The palette to pick from: the tab groups'. */
export const PROFILE_COLOURS = GROUP_COLORS

/** Hues far apart, for profiles with no colour picked; more go round again. */
const DEFAULT_HUES = ['#5681B8', '#D08866', '#7FB87F', '#B488C9', '#C4A140', '#7AAFAF']

export function profileColour(profiles: readonly Profile[], profileId: string): string {
  const at = profiles.findIndex((p) => p.id === profileId)
  return profiles[at]?.color ?? DEFAULT_HUES[Math.max(0, at) % DEFAULT_HUES.length]
}

/** A colour for a new profile: the first default no profile shows yet. */
export function nextProfileColour(profiles: readonly Profile[]): string {
  const taken = new Set(profiles.map((p) => profileColour(profiles, p.id).toLowerCase()))
  return DEFAULT_HUES.find((c) => !taken.has(c.toLowerCase())) ?? DEFAULT_HUES[profiles.length % DEFAULT_HUES.length]
}
