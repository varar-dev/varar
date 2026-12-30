import type { Globs } from '@varar/config'

export interface FileSystem {
  list(globs: Globs): Promise<string[]>
  read(path: string): Promise<string>
  write(path: string, content: string): Promise<void>
  // Copy a file, bytes and all, making the directories it needs (ADR 0024: an
  // image the run produced, over the one the oath points at).
  copy(from: string, to: string): Promise<void>
  // Whether a path matches the given globs (include minus exclude). Used to
  // recognise oath docs that may not be on disk yet (unsaved editor buffers),
  // which `list` — being disk-backed — cannot see.
  matches(path: string, globs: Globs): boolean
}
