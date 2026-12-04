//! Read-only, bounded transport for the model viewer. Never extracts archives to disk.
use serde::Serialize;
use std::{fs, io::Read, path::{Component, Path, PathBuf}};

const MAX_FILE: u64 = 24 * 1024 * 1024;
const MAX_XML: u64 = 32 * 1024 * 1024;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PreviewSource {
    format: String,
    bytes: Vec<u8>,
    documents: Vec<ModelDocument>,
}
#[derive(Serialize)]
pub struct ModelDocument { path: String, xml: String }

fn resolve_file(base: &Path, relative: &str) -> Result<PathBuf, String> {
    // Reject Windows prefixes, ADS, empty segments and traversal even on non-Windows hosts.
    if relative.is_empty() || relative.contains(['\\', ':'])
        || relative.split('/').any(|s| s.is_empty() || s == "." || s == "..")
        || Path::new(relative).components().any(|c| !matches!(c, Component::Normal(_))) {
        return Err("Ungültiger relativer Modellpfad".into());
    }
    let base = base.canonicalize().map_err(|e| e.to_string())?;
    let path = base.join(relative).canonicalize().map_err(|_| "Modelldatei nicht gefunden")?;
    if !path.starts_with(&base) || !path.is_file() {
        return Err("Modell liegt außerhalb des Projektordners".into());
    }
    Ok(path)
}

pub fn read(base: &Path, relative: &str) -> Result<PreviewSource, String> {
    let path = resolve_file(base, relative)?;
    let extension = path.extension().and_then(|s| s.to_str()).unwrap_or("").to_ascii_lowercase();
    if !["stl", "3mf", "obj"].contains(&extension.as_str()) { return Err("Nur STL, 3MF und OBJ werden unterstützt".into()); }
    let mut file = fs::File::open(path).map_err(|e| e.to_string())?;
    if file.metadata().map_err(|e| e.to_string())?.len() > MAX_FILE {
        return Err("Modell überschreitet das Vorschau-Limit von 24 MiB".into());
    }
    let mut bytes = Vec::new();
    (&mut file).take(MAX_FILE + 1).read_to_end(&mut bytes).map_err(|e| e.to_string())?;
    if bytes.len() as u64 > MAX_FILE { return Err("Modelldatei ist zu groß".into()); }
    if extension != "3mf" { return Ok(PreviewSource { format: extension, bytes, documents: vec![] }); }
    let documents = archive_documents(std::io::Cursor::new(bytes))?;
    Ok(PreviewSource { format: extension, bytes: vec![], documents })
}

#[tauri::command]
pub async fn read_project_tile_image(id: String, relative_path: String) -> Result<tauri::ipc::Response, String> {
    tauri::async_runtime::spawn_blocking(move || {
        const LIMIT: u64 = 4 * 1024 * 1024;
        let path = resolve_file(&super::preview_project_dir(&id)?, &relative_path)?;
        let extension = path.extension().and_then(|value| value.to_str()).unwrap_or("").to_ascii_lowercase();
        if !matches!(extension.as_str(), "png" | "jpg" | "jpeg" | "webp" | "gif" | "bmp") {
            return Err("Für dieses Bildformat gibt es keine Vorschau.".into());
        }
        let file = fs::File::open(path).map_err(|error| error.to_string())?;
        if file.metadata().map_err(|error| error.to_string())?.len() > LIMIT {
            return Err("Bild ist zu groß für die Dateikachel.".into());
        }
        let mut bytes = Vec::new();
        file.take(LIMIT + 1).read_to_end(&mut bytes).map_err(|error| error.to_string())?;
        if bytes.len() as u64 > LIMIT { return Err("Bild ist zu groß für die Dateikachel.".into()); }
        Ok(tauri::ipc::Response::new(bytes))
    }).await.map_err(|error| error.to_string())?
}

fn archive_documents(input: std::io::Cursor<Vec<u8>>) -> Result<Vec<ModelDocument>, String> {
    // zip 2.x indexes entries by name and silently coalesces duplicates. Compare
    // its entry count to the end-of-central-directory count before trusting it.
    let raw = input.get_ref();
    let end = (0..raw.len().saturating_sub(21)).rev().find(|&i| {
        raw.get(i..i+4) == Some(b"PK\x05\x06")
            && i + 22 + u16::from_le_bytes([raw[i+20], raw[i+21]]) as usize == raw.len()
    }).ok_or("Ungültiges 3MF-ZIP-Verzeichnis")?;
    let entry_count = u16::from_le_bytes([raw[end+10], raw[end+11]]) as usize;
    if entry_count > 4096 { return Err("Zu viele Einträge oder nicht unterstütztes ZIP64-Archiv".into()); }
    let mut archive = zip::ZipArchive::new(input).map_err(|_| "Ungültiges 3MF-Archiv")?;
    if archive.len() != entry_count { return Err("Mehrdeutige oder doppelte ZIP-Einträge".into()); }
    if archive.len() > 4096 { return Err("Zu viele Einträge im 3MF-Archiv".into()); }
    let mut total = 0;
    let mut documents = Vec::new();
    let mut names = std::collections::HashSet::new();
    for i in 0..archive.len() {
        let mut entry = archive.by_index(i).map_err(|e| e.to_string())?;
        let path = entry.name().to_owned();
        if !(path.to_ascii_lowercase().ends_with(".model") || path == "_rels/.rels") { continue; }
        if path.contains(['\\', ':']) || path.starts_with('/') || path.split('/').any(|s| s == ".." || s == "." || s.is_empty()) {
            return Err("Ungültiger interner 3MF-Pfad".into());
        }
        if !names.insert(path.clone()) { return Err("Doppelter interner 3MF-Pfad".into()); }
        if documents.len() >= 128 || entry.size() > MAX_XML - total { return Err("3MF-Modelldaten sind zu groß".into()); }
        let mut data = Vec::new();
        (&mut entry).take(MAX_XML - total + 1).read_to_end(&mut data).map_err(|e| e.to_string())?;
        total += data.len() as u64;
        if total > MAX_XML { return Err("3MF-Modelldaten sind zu groß".into()); }
        let xml = String::from_utf8(data).map_err(|_| "3MF benötigt UTF-8-Modelldaten")?;
        documents.push(ModelDocument { path, xml });
    }
    if !documents.iter().any(|d| d.path.to_ascii_lowercase().ends_with(".model")) {
        return Err("3MF enthält kein geometrisches Modell (möglicherweise nur G-Code)".into());
    }
    Ok(documents)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Cursor, Write};
    fn archive(entries: &[(&str, &str)]) -> Cursor<Vec<u8>> {
        let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
        for (name, data) in entries {
            zip.start_file(*name, zip::write::SimpleFileOptions::default()).unwrap();
            zip.write_all(data.as_bytes()).unwrap();
        }
        zip.finish().unwrap()
    }
    #[test]
    fn multipart_archive_is_read_without_extracting_auxiliary_files() {
        let docs = archive_documents(archive(&[("_rels/.rels", "relationships"), ("3D/main.model", "one"), ("3D/Objects/part.model", "two"), ("Metadata/config.json", "ignored")])).unwrap();
        assert_eq!(docs.len(), 3);
        assert_eq!(docs[2].xml, "two");
    }
    #[test]
    fn rejects_bad_archives_and_unsafe_or_duplicate_model_paths() {
        assert!(archive_documents(Cursor::new(b"broken".to_vec())).is_err());
        assert!(archive_documents(archive(&[("Metadata/test", "no geometry")])).is_err());
        assert!(archive_documents(archive(&[("../escape.model", "bad")])).is_err());
        // ZipWriter rejects duplicates; mutate equal-length names in both headers.
        let mut duplicate = archive(&[("3D/a.model", "a"), ("3D/b.model", "b")]).into_inner();
        for i in 0..duplicate.len() - 10 {
            if &duplicate[i..i+10] == b"3D/b.model" { duplicate[i+3] = b'a'; }
        }
        assert!(archive_documents(Cursor::new(duplicate)).is_err());
    }
    #[test]
    fn file_transport_is_bounded_read_only_and_confined() {
        let base = std::env::temp_dir().join(format!("3db-preview-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&base).unwrap();
        let data = b"solid test\nendsolid test\n";
        fs::write(base.join("test.STL"), data).unwrap();
        assert_eq!(read(&base, "test.STL").unwrap().bytes, data);
        assert_eq!(fs::read(base.join("test.STL")).unwrap(), data);
        for path in ["../test.STL", "C:/test.STL", "/test.STL", "a\\test.STL", "test.STL:stream", "./test.STL"] {
            assert!(read(&base, path).is_err(), "{path}");
        }
        let huge = fs::File::create(base.join("large.stl")).unwrap();
        huge.set_len(MAX_FILE + 1).unwrap();
        assert!(read(&base, "large.stl").is_err());
        fs::write(base.join("text.txt"), data).unwrap();
        assert!(read(&base, "text.txt").is_err());
        fs::remove_dir_all(base).unwrap();
    }
}
