/** The editor Settings opens a text in (main/external-editor.ts): the
 *  system's default for the file, or a program picked once. */
export type ExternalEditor = { kind: 'system' } | { kind: 'program'; path: string }
