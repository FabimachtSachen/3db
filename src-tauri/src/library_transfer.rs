use rusqlite::{Connection, OpenFlags};
use sha2::{Digest, Sha256};
use std::{fs, path::{Path, PathBuf}, time::Duration};

const DB: &str = ".3db/3db.db";
const BACKUP_CHECKSUM: &str = ".3db/backup-sha256";

fn files(root: &Path) -> Result<(Vec<PathBuf>, Vec<PathBuf>), String> {
    let mut directories = Vec::new();
    let mut files = Vec::new();
    let mut pending = vec![PathBuf::new()];
    while let Some(directory) = pending.pop() {
        for entry in fs::read_dir(root.join(&directory)).map_err(|e| e.to_string())? {
            let entry = entry.map_err(|e| e.to_string())?;
            let relative = directory.join(entry.file_name());
            let path = entry.path();
            let kind = entry.file_type().map_err(|e| e.to_string())?;
            if kind.is_symlink() || path.canonicalize().map_err(|e| e.to_string())? != root.join(&relative) {
                return Err(format!("Verknüpfungen können nicht übernommen werden: {}", relative.display()));
            }
            if kind.is_dir() {
                pending.push(relative.clone());
                directories.push(relative);
            } else if kind.is_file() {
                if ![DB, ".3db/3db.db-wal", ".3db/3db.db-shm", ".3db/3db.db-journal"]
                    .iter().any(|name| relative == Path::new(name)) {
                    files.push(relative);
                }
            } else {
                return Err(format!("Unbekannter Dateityp: {}", relative.display()));
            }
        }
    }
    directories.sort();
    files.sort();
    Ok((directories, files))
}

fn snapshot(source: &Path, staged: &Path) -> Result<(), String> {
    let input_db = source.join(DB);
    if input_db.canonicalize().map_err(|e| e.to_string())? != input_db {
        return Err("Die Quelldatenbank liegt auf einer Verknüpfung".into());
    }
    let guard = Connection::open_with_flags(&input_db, OpenFlags::SQLITE_OPEN_READ_WRITE)
        .map_err(|e| e.to_string())?;
    guard.busy_timeout(Duration::from_secs(3)).map_err(|e| e.to_string())?;
    guard.execute_batch("BEGIN IMMEDIATE").map_err(|e| format!("Quellbibliothek ist in Benutzung: {e}"))?;

    let (directories, entries) = files(source)?;
    for path in &directories {
        fs::create_dir_all(staged.join(path)).map_err(|e| e.to_string())?;
    }
    for path in &entries {
        fs::copy(source.join(path), staged.join(path))
            .map_err(|e| format!("{}: {e}", path.display()))?;
    }
    let output_db = staged.join(DB);
    let reader = Connection::open_with_flags(&input_db, OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(|e| e.to_string())?;
    reader.execute("VACUUM INTO ?1", [output_db.to_str().ok_or("Ungültiger Zielpfad")?])
        .map_err(|e| format!("Datenbankkopie konnte nicht erstellt werden: {e}"))?;
    let copied = Connection::open_with_flags(output_db, OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(|e| e.to_string())?;
    let check: String = copied.query_row("PRAGMA integrity_check", [], |row| row.get(0))
        .map_err(|e| e.to_string())?;
    if check != "ok" { return Err(format!("Die Datenbankkopie ist fehlerhaft: {check}")); }
    for path in &entries {
        if super::hash_file(&source.join(path))? != super::hash_file(&staged.join(path))? {
            return Err(format!("Datei wurde während der Übernahme geändert: {}", path.display()));
        }
    }
    if files(source)? != (directories, entries) {
        return Err("Die Quellbibliothek hat sich während der Übernahme geändert.".into());
    }
    Ok(())
}

pub fn copy_library(source: &Path, target: &Path) -> Result<(), String> {
    transfer_library(source, target, |_| Ok(()))
}

fn transfer_library(
    source: &Path,
    target: &Path,
    prepare: impl FnOnce(&Path) -> Result<(), String>,
) -> Result<(), String> {
    use std::sync::Mutex;
    static TRANSFER: Mutex<()> = Mutex::new(());
    let _transfer = TRANSFER.try_lock().map_err(|_| "Eine Übernahme läuft bereits.")?;
    let source = source.canonicalize().map_err(|e| e.to_string())?;
    let target = target.canonicalize().map_err(|e| e.to_string())?;
    if source.starts_with(&target) || target.starts_with(&source) {
        return Err("Quelle und Ziel müssen getrennte Bibliotheksordner sein.".into());
    }
    if fs::read_dir(&target).map_err(|e| e.to_string())?.next().is_some() {
        return Err("Wähle für den Umzug einen leeren Zielordner.".into());
    }
    let stage = target.with_file_name(format!(".3db-umzug-{}", uuid::Uuid::new_v4()));
    fs::create_dir(&stage).map_err(|e| format!("Temporärer Ordner neben dem Ziel konnte nicht erstellt werden: {e}"))?;
    let result = snapshot(&source, &stage).and_then(|_| prepare(&stage)).and_then(|_| {
        fs::remove_dir(&target).map_err(|e| format!("Der Zielordner muss leer bleiben: {e}"))?;
        if let Err(error) = fs::rename(&stage, &target) {
            let _ = fs::create_dir(&target);
            return Err(format!("Zielbibliothek konnte nicht aktiviert werden: {error}"));
        }
        Ok(())
    });
    if let Err(error) = result {
        return match fs::remove_dir_all(&stage) {
            Ok(()) => Err(error),
            Err(cleanup) => Err(format!("{error}. Temporärer Ordner {} konnte nicht entfernt werden: {cleanup}", stage.display())),
        };
    }
    Ok(())
}

fn backup_digest(root: &Path) -> Result<String, String> {
    let (directories, entries) = files(root)?;
    let mut digest = Sha256::new();
    for path in directories {
        digest.update(b"D");
        digest.update(path.to_str().ok_or("Ungültiger Ordnername")?.as_bytes());
        digest.update([0]);
    }
    for path in entries.into_iter().filter(|path| path != Path::new(BACKUP_CHECKSUM))
        .chain(std::iter::once(PathBuf::from(DB))) {
        digest.update(b"F");
        digest.update(path.to_str().ok_or("Ungültiger Dateiname")?.as_bytes());
        digest.update([0]);
        digest.update(super::hash_file(&root.join(path))?.as_bytes());
    }
    Ok(format!("{:x}", digest.finalize()))
}

fn make_backup(source: &Path, target: &Path) -> Result<(), String> {
    transfer_library(source, target, |stage| {
        let checksum = backup_digest(stage)?;
        super::library_preferences::write_atomic(&stage.join(BACKUP_CHECKSUM), checksum.as_bytes())
    })
}

fn check_backup(root: &Path) -> Result<(), String> {
    let marker = root.join(BACKUP_CHECKSUM);
    if marker.canonicalize().map_err(|_| "Keine 3db-Sicherung mit Prüfsumme gefunden")? != marker
        || fs::metadata(&marker).map_err(|e| e.to_string())?.len() != 64 {
        return Err("Ungültige Sicherungsprüfsumme.".into());
    }
    for suffix in ["-wal", "-journal"] {
        if fs::metadata(root.join(format!("{DB}{suffix}"))).is_ok_and(|meta| meta.len() > 0) {
            return Err("Die Sicherungsdatenbank wurde geöffnet oder verändert.".into());
        }
    }
    let expected = fs::read_to_string(marker).map_err(|e| e.to_string())?;
    if backup_digest(root)? != expected { return Err("Die Sicherung ist unvollständig oder wurde verändert.".into()); }
    let db = Connection::open_with_flags(root.join(DB), OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(|e| e.to_string())?;
    let result: String = db.query_row("PRAGMA integrity_check", [], |row| row.get(0)).map_err(|e| e.to_string())?;
    if result != "ok" { return Err(format!("Fehler in der Sicherungsdatenbank: {result}")); }
    Ok(())
}

fn independent_destination(path: &str) -> Result<PathBuf, String> {
    let target = Path::new(path).canonicalize().map_err(|e| e.to_string())?;
    let default = super::production_root()?;
    let configured = super::library_preferences::active(default.clone()).ok();
    for library in [Some(default), configured, Some(super::root()?)] .into_iter().flatten() {
        let library = library.canonicalize().unwrap_or(library);
        if target.starts_with(&library) || library.starts_with(&target) {
            return Err("Wähle einen separaten Zielordner außerhalb der Projektbibliotheken.".into());
        }
    }
    Ok(target)
}

#[tauri::command]
pub async fn create_library_backup(target: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        make_backup(&super::root()?, &independent_destination(&target)?)
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn verify_library_backup(source: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        check_backup(&Path::new(&source).canonicalize().map_err(|e| e.to_string())?)
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn restore_library_backup(source: String, target: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let source = Path::new(&source).canonicalize().map_err(|e| e.to_string())?;
        restore_backup(&source, &independent_destination(&target)?)
    }).await.map_err(|e| e.to_string())?
}

fn restore_backup(source: &Path, target: &Path) -> Result<(), String> {
    check_backup(source)?;
    transfer_library(source, target, |stage| {
        check_backup(source)?;
        fs::remove_file(stage.join(BACKUP_CHECKSUM)).map_err(|e| e.to_string())
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn migration_preserves_files_wal_projects_and_source_and_rejects_nonempty_target() {
        let parent = std::env::temp_dir().join(format!("3db-move-test-{}", uuid::Uuid::new_v4()));
        let source = parent.join("source");
        let target = parent.join("target");
        fs::create_dir_all(source.join(".3db/previews")).unwrap();
        fs::create_dir_all(source.join("Projects/test/Models")).unwrap();
        fs::create_dir(&target).unwrap();
        let db = Connection::open(source.join(DB)).unwrap();
        db.execute_batch("PRAGMA journal_mode=WAL; CREATE TABLE projects (id TEXT, slug TEXT); INSERT INTO projects VALUES ('id', 'test');").unwrap();
        let model = Path::new("Projects/test/Models/test.stl");
        fs::write(source.join(model), b"model").unwrap();
        fs::write(source.join(".3db/previews/id.png"), b"cover").unwrap();
        copy_library(&source, &target).unwrap();
        assert_eq!(fs::read(source.join(model)).unwrap(), b"model");
        assert_eq!(fs::read(target.join(model)).unwrap(), b"model");
        assert_eq!(fs::read(target.join(".3db/previews/id.png")).unwrap(), b"cover");
        let dest = Connection::open(target.join(DB)).unwrap();
        assert_eq!(dest.query_row("SELECT slug FROM projects", [], |r| r.get::<_, String>(0)).unwrap(), "test");
        assert!(copy_library(&source, &target).is_err());
        let backup = parent.join("backup");
        fs::create_dir(&backup).unwrap();
        make_backup(&source, &backup).unwrap();
        let backup = backup.canonicalize().unwrap();
        check_backup(&backup).unwrap();
        let restored = parent.join("restored");
        fs::create_dir(&restored).unwrap();
        restore_backup(&backup, &restored).unwrap();
        assert_eq!(fs::read(restored.join(model)).unwrap(), b"model");
        assert!(!restored.join(BACKUP_CHECKSUM).exists());
        fs::write(backup.join(model), b"changed").unwrap();
        assert!(check_backup(&backup).is_err());
        drop((dest, db));
        fs::remove_dir_all(parent).unwrap();
    }
}
