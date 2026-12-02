package runner

import (
	"os"
	"path/filepath"

	"github.com/varar-dev/varar/go/core"
)

// FileBaselineStore is the filesystem BaselineStore: the committed drift
// baseline lives at the project root as varar.lock. The core owns the format;
// this only reads and writes the raw text.
type FileBaselineStore struct {
	path       string
	legacyPath string
}

// NewFileBaselineStore builds a store rooted at root/varar.lock. A version 2
// root/varar.lock.json is read only while varar.lock is absent, and the first
// write deletes it (ADR 0017).
func NewFileBaselineStore(root string) *FileBaselineStore {
	return &FileBaselineStore{
		path:       filepath.Join(root, core.LockFileName),
		legacyPath: filepath.Join(root, core.LegacyLockFileName),
	}
}

// Read returns the lock's text: varar.lock, else a legacy varar.lock.json being
// migrated, else ok=false (no baseline yet). core.ParseLockFile reads both
// formats.
func (s *FileBaselineStore) Read() (string, bool) {
	for _, path := range []string{s.path, s.legacyPath} {
		if b, err := os.ReadFile(path); err == nil {
			return string(b), true
		}
	}
	return "", false
}

// Write persists varar.lock (best-effort) and retires a legacy varar.lock.json
// so the project is left with exactly one baseline.
func (s *FileBaselineStore) Write(contents string) {
	if err := os.WriteFile(s.path, []byte(contents), 0o644); err == nil {
		_ = os.Remove(s.legacyPath)
	}
}
