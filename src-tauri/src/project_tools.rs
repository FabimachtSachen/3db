use rusqlite::params;
use serde::{Deserialize, Serialize};
use std::{collections::BTreeMap, path::Path};

#[tauri::command]
pub async fn project_file_index(ids: Vec<String>) -> Result<BTreeMap<String, Vec<super::ProjectFile>>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut files = BTreeMap::new();
        for id in ids {
            if let Ok(folder) = super::preview_project_dir(&id) {
                files.insert(id, super::walk_files(&folder)?);
            }
        }
        Ok(files)
    }).await.map_err(|e| e.to_string())?
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PrintInput {
    variant_id: Option<String>,
    material: String,
    profile: String,
    outcome: String,
    notes: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PrintEntry {
    id: String,
    variant_name: String,
    material: String,
    profile: String,
    outcome: String,
    notes: String,
    created_at: String,
}

#[tauri::command]
pub fn list_print_entries(id: String) -> Result<Vec<PrintEntry>, String> {
    let conn = super::database()?;
    let mut statement = conn.prepare(
        "SELECT id,variant_name,material,profile,outcome,notes,created_at
         FROM print_entries WHERE project_id=?1 ORDER BY created_at DESC,id DESC"
    ).map_err(|e| e.to_string())?;
    let rows = statement.query_map([id], |r| Ok(PrintEntry {
        id: r.get(0)?, variant_name: r.get(1)?, material: r.get(2)?, profile: r.get(3)?,
        outcome: r.get(4)?, notes: r.get(5)?, created_at: r.get(6)?,
    })).map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn append_print_entry(id: String, input: PrintInput) -> Result<Vec<PrintEntry>, String> {
    let material = input.material.trim();
    let profile = input.profile.trim();
    let notes = input.notes.trim();
    if material.is_empty() || material.chars().count() > 120 || profile.chars().count() > 200
        || notes.chars().count() > 2000 || !matches!(input.outcome.as_str(), "success" | "partial" | "failed") {
        return Err("Bitte prüfe Material, Profil und Ergebnis des Drucks.".into());
    }
    let conn = super::database()?;
    let variant_name = match input.variant_id.as_ref() {
        Some(variant) => conn.query_row("SELECT name FROM variants WHERE project_id=?1 AND id=?2",
            params![id, variant], |r| r.get::<_, String>(0)).map_err(|_| "Projektvariante nicht gefunden")?,
        None => String::new(),
    };
    conn.execute(
        "INSERT INTO print_entries (id,project_id,variant_id,variant_name,material,profile,outcome,notes,created_at)
         VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9)",
        params![uuid::Uuid::new_v4().to_string(), id, input.variant_id, variant_name, material, profile,
            input.outcome, notes, chrono::Utc::now().to_rfc3339()],
    ).map_err(|e| e.to_string())?;
    list_print_entries(id)
}

#[tauri::command]
pub fn open_model_in_bambu(id: String, relative_path: String, executable: String) -> Result<(), String> {
    let base = super::preview_project_dir(&id)?;
    let relative = Path::new(&relative_path);
    if relative_path.contains(['\\', ':']) || relative.components().any(|c| !matches!(c, std::path::Component::Normal(_))) {
        return Err("Ungültiger Modellpfad".into());
    }
    let model = base.join(relative).canonicalize().map_err(|_| "Modelldatei nicht gefunden")?;
    if !model.starts_with(&base) || !model.is_file() || !model.extension().and_then(|ext| ext.to_str())
        .is_some_and(|ext| ["3mf", "stl", "obj", "step", "stp"].iter().any(|kind| ext.eq_ignore_ascii_case(kind))) {
        return Err("Diese Datei kann nicht als Modell geöffnet werden.".into());
    }
    let executable = Path::new(&executable).canonicalize().map_err(|_| "Bambu Studio wurde am gewählten Ort nicht gefunden")?;
    if !executable.is_file() || !executable.file_name().and_then(|name| name.to_str())
        .is_some_and(|name| name.eq_ignore_ascii_case("bambu-studio.exe")) {
        return Err("Bitte die Datei bambu-studio.exe auswählen.".into());
    }
    let mut command = std::process::Command::new(&executable);
    if let Some(folder) = executable.parent() { command.current_dir(folder); }
    command.arg(model).spawn().map_err(|e| format!("Bambu Studio konnte nicht gestartet werden: {e}"))?;
    Ok(())
}
