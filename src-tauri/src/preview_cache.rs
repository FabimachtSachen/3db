use std::{fs, io::Read, path::PathBuf};

const MAX_IMAGE: usize = 2 * 1024 * 1024;
const PNG: &[u8] = b"\x89PNG\r\n\x1a\n";

fn cache_path(id: &str, create: bool) -> Result<Option<PathBuf>, String> {
    super::preview_project_dir(id)?;
    let id = uuid::Uuid::parse_str(id).map_err(|_| "Ungültige Projekt-ID")?;
    let root = super::root()?.canonicalize().map_err(|e| e.to_string())?;
    let metadata = root.join(".3db").canonicalize().map_err(|e| e.to_string())?;
    if !metadata.starts_with(&root) { return Err("Ungültiger Bibliothekspfad".into()); }
    let directory = metadata.join("previews");
    if create { fs::create_dir_all(&directory).map_err(|e| e.to_string())?; }
    let directory = match directory.canonicalize() {
        Ok(path) => path,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound && !create => return Ok(None),
        Err(e) => return Err(e.to_string()),
    };
    if !directory.starts_with(&metadata) { return Err("Ungültiger Vorschauordner".into()); }
    Ok(Some(directory.join(format!("{id}.png"))))
}

#[tauri::command]
pub fn read_project_thumbnail(id: String) -> Result<Option<Vec<u8>>, String> {
    let Some(path) = cache_path(&id, false)? else { return Ok(None) };
    let actual = match path.canonicalize() {
        Ok(path) => path,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(e.to_string()),
    };
    if actual != path { return Err("Ungültige Vorschaudatei".into()); }
    let mut image = Vec::new();
    fs::File::open(actual).map_err(|e| e.to_string())?
        .take((MAX_IMAGE + 1) as u64).read_to_end(&mut image).map_err(|e| e.to_string())?;
    Ok((image.len() <= MAX_IMAGE && image.starts_with(PNG)).then_some(image))
}

#[tauri::command]
pub fn save_project_thumbnail(id: String, image: Vec<u8>) -> Result<(), String> {
    if image.len() > MAX_IMAGE || !image.starts_with(PNG) {
        return Err("Ungültiges oder zu großes Vorschaubild".into());
    }
    let path = cache_path(&id, true)?.ok_or("Vorschauordner fehlt")?;
    super::library_preferences::write_atomic(&path, &image)
}
