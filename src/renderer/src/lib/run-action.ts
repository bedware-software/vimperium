// Runs a command (a shortcut's id) as its keys would; App.tsx listens.
export const RUN_ACTION_EVENT = 'vimperium-run-action'

export function runAction(action: string): void {
  window.dispatchEvent(new CustomEvent<string>(RUN_ACTION_EVENT, { detail: action }))
}
