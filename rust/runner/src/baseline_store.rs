//! The filesystem `BaselineStore`: the committed drift baseline lives at the
//! project root as `varar.lock`. The core owns the format; this only reads and
//! writes the raw text.

use std::path::{Path, PathBuf};
use varar_core::drift::{BaselineStore, LEGACY_LOCK_FILE_NAME, LOCK_FILE_NAME};

pub struct FileBaselineStore {
    path: PathBuf,
    /// Where a version 2 baseline lived (ADR 0017). Read only while `varar.lock`
    /// is absent; the first write deletes it.
    legacy_path: PathBuf,
}

impl FileBaselineStore {
    pub fn new(root: &Path) -> FileBaselineStore {
        FileBaselineStore {
            path: root.join(LOCK_FILE_NAME),
            legacy_path: root.join(LEGACY_LOCK_FILE_NAME),
        }
    }
}

impl BaselineStore for FileBaselineStore {
    /// `varar.lock`, else a legacy `varar.lock.json` being migrated, else `None`
    /// (no baseline yet). The core's `parse_lock_file` reads both formats.
    fn read(&self) -> Option<String> {
        std::fs::read_to_string(&self.path)
            .or_else(|_| std::fs::read_to_string(&self.legacy_path))
            .ok()
    }

    /// Writes `varar.lock`, and retires a legacy `varar.lock.json` so the
    /// project is left with exactly one baseline.
    fn write(&mut self, contents: &str) {
        if std::fs::write(&self.path, contents).is_ok() {
            let _ = std::fs::remove_file(&self.legacy_path);
        }
    }
}
