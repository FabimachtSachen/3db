use std::{fs, io::Read, path::{Path, PathBuf}};
use sha2::{Digest, Sha256};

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

fn read_selection(path: &Path) -> Result<Option<String>, String> {
    let path = path.with_extension("json");
    let actual = match path.canonicalize() {
        Ok(path) => path,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(e.to_string()),
    };
    if path != actual { return Err("Ungültige Vorschaueinstellung".into()); }
    let mut bytes = Vec::new();
    fs::File::open(actual).map_err(|e| e.to_string())?.take(32769)
        .read_to_end(&mut bytes).map_err(|e| e.to_string())?;
    if bytes.len() > 32768 { return Err("Vorschaueinstellung ist zu groß".into()); }
    serde_json::from_slice(&bytes).map_err(|e| e.to_string())
}

fn image_path(path: PathBuf, selection: Option<&str>) -> PathBuf {
    match selection {
        Some(file) => path.with_extension(format!("{:x}.png", Sha256::digest(file.as_bytes()))),
        None => path,
    }
}

#[tauri::command]
pub fn get_project_preview_selection(id: String) -> Result<Option<String>, String> {
    match cache_path(&id, false)? {
        Some(path) => read_selection(&path),
        None => Ok(None),
    }
}

#[tauri::command]
pub fn set_project_preview_selection(id: String, relative_path: Option<String>) -> Result<(), String> {
    if let Some(selected) = &relative_path {
        let project = super::preview_project_dir(&id)?;
        let candidates = super::walk_files(&project)?;
        if !candidates.iter().any(|file| file.relative_path == *selected
            && matches!(file.extension.as_str(), "3mf" | "stl" | "obj")) {
            return Err("Die ausgewählte Modelldatei gehört nicht zum Projekt.".into());
        }
    }
    let path = cache_path(&id, true)?.ok_or("Vorschauordner fehlt")?.with_extension("json");
    let bytes = serde_json::to_vec(&relative_path).map_err(|e| e.to_string())?;
    super::library_preferences::write_atomic(&path, &bytes)
}

#[tauri::command]
pub fn read_project_thumbnail(id: String) -> Result<Option<Vec<u8>>, String> {
    let Some(path) = cache_path(&id, false)? else { return Ok(None) };
    let selection = read_selection(&path)?;
    let path = image_path(path, selection.as_deref());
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
pub fn save_project_thumbnail(id: String, image: Vec<u8>, selection: Option<String>) -> Result<(), String> {
    if image.len() > MAX_IMAGE || !image.starts_with(PNG) {
        return Err("Ungültiges oder zu großes Vorschaubild".into());
    }
    let path = cache_path(&id, true)?.ok_or("Vorschauordner fehlt")?;
    let path = image_path(path, selection.as_deref());
    super::library_preferences::write_atomic(&path, &image)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn explicitly_selected_models_do_not_reuse_the_automatic_or_other_model_images() {
        let base = PathBuf::from("cache/project.png");
        assert_eq!(image_path(base.clone(), None), base);
        assert_ne!(image_path(base.clone(), Some("Models/a.stl")), base);
        assert_ne!(image_path(base.clone(), Some("Models/a.stl")),
            image_path(base, Some("Models/b.stl")));
    }
}
