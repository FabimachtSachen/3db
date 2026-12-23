use std::{fs, path::{Path, PathBuf}, sync::OnceLock};
use rusqlite::{Connection, OpenFlags};

static ACTIVE: OnceLock<Result<PathBuf, String>> = OnceLock::new();

fn config_path() -> Result<PathBuf, String> {
    Ok(dirs::config_dir().ok_or("Windows-Konfigurationsordner fehlt")?
        .join("3db").join("library.json"))
}

pub fn active(default: PathBuf) -> Result<PathBuf, String> {
    ACTIVE.get_or_init(|| {
        match fs::read(config_path()?) {
            Ok(data) => {
                let path: PathBuf = serde_json::from_slice(&data)
                    .map_err(|e| format!("Projektablage-Konfiguration: {e}"))?;
                path.canonicalize().map_err(|e| format!("Gewählte Projektablage nicht erreichbar: {e}"))
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(default),
            Err(e) => Err(e.to_string()),
        }
    }).clone()
}

pub fn write_atomic(path: &Path, data: &[u8]) -> Result<(), String> {
    let temp = path.with_extension(format!("{}.tmp", uuid::Uuid::new_v4()));
    let result = fs::write(&temp, data).and_then(|_| fs::rename(&temp, path));
    if result.is_err() { let _ = fs::remove_file(temp); }
    result.map_err(|e| e.to_string())
}

fn validate_library(path: &Path) -> Result<(), String> {
    if fs::read_dir(path).map_err(|e| e.to_string())?.next().is_none() {
        return Ok(());
    }
    let projects = path.join("Projects").canonicalize().map_err(|_| "Projects-Ordner fehlt")?;
    let db = path.join(".3db/3db.db").canonicalize().map_err(|_| "3db-Datenbank fehlt")?;
    if !projects.starts_with(path) || !projects.is_dir() || !db.starts_with(path) || !db.is_file() {
        return Err("Ungültige Bibliotheksstruktur".into());
    }
    let conn = Connection::open_with_flags(db, OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(|e| e.to_string())?;
    conn.prepare("SELECT id, slug FROM projects LIMIT 0")
        .map_err(|_| "Keine gültige 3db-Projektdatenbank")?;
    Ok(())
}

#[tauri::command]
pub async fn set_next_library(path: String, migrate: Option<bool>) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || select_library(&path, migrate.unwrap_or(false)))
        .await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn restart_after_library_transfer(app: tauri::AppHandle) {
    app.restart();
}

fn select_library(path: &str, migrate: bool) -> Result<String, String> {
    if std::env::var_os("THREEDB_AUDIT_ROOT").is_some() {
        return Err("Die Ablage ist im isolierten Audit-Modus fest vorgegeben.".into());
    }
    let chosen = Path::new(&path).canonicalize().map_err(|e| e.to_string())?;
    if chosen.parent().is_none() || !chosen.is_dir() {
        return Err("Bitte einen Bibliotheksordner auf dem Laufwerk auswählen.".into());
    }
    let default = super::production_root()?;
    for root in std::iter::once(default).chain(super::root().ok()) {
        if let Ok(root) = root.canonicalize() {
            if chosen != root && (chosen.starts_with(&root) || root.starts_with(&chosen)) {
                return Err("Bitte einen Ordner außerhalb bestehender 3db-Bibliotheken wählen.".into());
            }
        }
    }
    if !migrate { validate_library(&chosen)?; }
    let probe = chosen.join(format!(".3db-write-test-{}", uuid::Uuid::new_v4()));
    let file = fs::OpenOptions::new().write(true).create_new(true).open(&probe)
        .map_err(|e| format!("Bibliotheksordner ist nicht beschreibbar: {e}"))?;
    drop(file);
    fs::remove_file(probe).map_err(|e| e.to_string())?;
    let path = config_path()?;
    fs::create_dir_all(path.parent().ok_or("Konfigurationsordner fehlt")?).map_err(|e| e.to_string())?;
    let data = serde_json::to_vec(&chosen).map_err(|e| e.to_string())?;
    if migrate {
        super::library_transfer::copy_library(&super::root()?, &chosen)?;
    }
    write_atomic(&path, &data)?;
    Ok(chosen.display().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_empty_folders_or_existing_libraries_can_be_selected() {
        let folder = std::env::temp_dir().join(format!("3db-choice-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&folder).unwrap();
        let folder = folder.canonicalize().unwrap();
        assert!(validate_library(&folder).is_ok());
        fs::create_dir(folder.join("Projects")).unwrap();
        assert!(validate_library(&folder).is_err());
        fs::create_dir(folder.join(".3db")).unwrap();
        {
            let db = Connection::open(folder.join(".3db/3db.db")).unwrap();
            db.execute("CREATE TABLE projects (id TEXT, slug TEXT)", []).unwrap();
        }
        assert!(validate_library(&folder).is_ok());
        fs::remove_dir_all(folder).unwrap();
    }
}
