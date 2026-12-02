import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { type BaselineStore, LEGACY_LOCK_FILE_NAME, LOCK_FILE_NAME } from '@varar/core'

// The committed drift baseline lives at the project root as varar.lock.
export function lockPath(cwd: string): string {
  return join(cwd, LOCK_FILE_NAME)
}

// Where a version 2 baseline lived (ADR 0017). Read only while varar.lock is
// absent; the first write deletes it.
export function legacyLockPath(cwd: string): string {
  return join(cwd, LEGACY_LOCK_FILE_NAME)
}

// The lock's text: varar.lock, else a legacy varar.lock.json being migrated,
// else null (no baseline yet). parseLockFile reads both formats.
export function readLockText(cwd: string): string | null {
  for (const path of [lockPath(cwd), legacyLockPath(cwd)]) {
    if (existsSync(path)) return readFileSync(path, 'utf8')
  }
  return null
}

// Write varar.lock, and retire a legacy varar.lock.json so the project is left
// with exactly one baseline.
export function writeLockText(cwd: string, contents: string): void {
  const path = lockPath(cwd)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, contents)
  rmSync(legacyLockPath(cwd), { force: true })
}

// The Node BaselineStore: varar.lock on disk. The core owns the format; this
// adapter only reads and writes the raw text.
export function createFileBaselineStore(cwd: string): BaselineStore {
  return {
    read: () => readLockText(cwd),
    write: (contents: string) => writeLockText(cwd, contents),
  }
}
