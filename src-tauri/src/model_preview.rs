//! Read-only, bounded transport for the model viewer. Never extracts archives to disk.
use serde::Serialize;
use std::{collections::HashSet, fs, io::Read, path::{Component, Path, PathBuf}};

const MAX_FILE: u64 = 24 * 1024 * 1024;
const MAX_3MF_ARCHIVE: u64 = 48 * 1024 * 1024;
const MAX_STL_SOURCE: u64 = 160 * 1024 * 1024;
const PREVIEW_TRIANGLE_TARGET: usize = 240_000;
const PREVIEW_TRIANGLE_MIN: usize = 150_000;
const DIRECT_TRIANGLE_LIMIT: usize = 300_000;
const MAX_XML: u64 = 64 * 1024 * 1024;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PreviewSource {
    format: String,
    bytes: Vec<u8>,
    documents: Vec<ModelDocument>,
    #[serde(skip_serializing_if = "Option::is_none")]
    simplification: Option<SimplificationInfo>,
}
#[derive(Serialize)]
#[serde(rename_all="camelCase")]
pub struct SimplificationInfo {
    source_triangles: usize,
    preview_triangles: usize,
    original_dimensions: [f64;3],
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


fn binary_stl_triangles(bytes: &[u8]) -> Result<Option<usize>, String> {
    if bytes.len() < 84 { return Ok(None); }
    let count = u32::from_le_bytes(bytes[80..84].try_into().unwrap()) as usize;
    let size = count.checked_mul(50).and_then(|n|n.checked_add(84))
        .ok_or("Ungültige STL-Dreieckszahl")?;
    Ok(if size == bytes.len() { Some(count) } else { None })
}

// Convert large ASCII STL in memory to a bounded binary STL transport.
// Do not modify the source file. Reject malformed or incomplete facet sequences.
fn convert_ascii_stl_for_preview(bytes: &[u8]) -> Result<(Vec<u8>,usize),String> {
    let source=std::str::from_utf8(bytes).map_err(|_|"Ungültige ASCII-STL-Kodierung")?;
    let mut out=vec![0u8;84];
    let mut state=0u8;
    let mut count=0usize;
    let mut vertices=[[0f32;3];3];
    let mut saw_solid=false;
    let mut saw_endsolid=false;
    for line in source.lines() {
        let line=line.trim();
        if line.is_empty(){continue;}
        let parts:Vec<&str>=line.split_whitespace().collect();
        if parts.is_empty(){continue;}
        match (state,parts[0].to_ascii_lowercase().as_str()) {
            (0,"solid") if !saw_solid=>{saw_solid=true;},
            (0,"facet") if saw_solid && !saw_endsolid && parts.get(1).is_some_and(|s|s.eq_ignore_ascii_case("normal")) && parts.len()==5 =>{
                // Normals are recomputed by the renderer; still validate input.
                for part in &parts[2..5]{let v=part.parse::<f64>().map_err(|_|"Ungültige STL-Normale")?;if !v.is_finite(){return Err("Ungültige STL-Normale".into())}}
                state=1;
            },
            (1,"outer") if parts.len()==2 && parts[1].eq_ignore_ascii_case("loop")=>{state=2;},
            (2..=4,"vertex") if parts.len()==4=>{
                let mut coords=[0f32;3];
                for axis in 0..3 {
                    let v=parts[axis+1].parse::<f64>().map_err(|_|"Ungültige STL-Koordinaten")?;
                    if !v.is_finite() || v.abs()>1e9 {return Err("Ungültige STL-Koordinaten".into());}
                    coords[axis]=v as f32;
                }
                vertices[(state-2) as usize]=coords;
                state+=1;
            },
            (5,"endloop") if parts.len()==1=>{state=6;},
            (6,"endfacet") if parts.len()==1=>{
                if count >= 2_500_000 {return Err("ASCII-STL enthält zu viele Dreiecke".into());}
                out.extend_from_slice(&[0u8;12]);
                for p in vertices {for v in p {out.extend_from_slice(&v.to_le_bytes());}}
                out.extend_from_slice(&[0u8;2]);
                count+=1;
                state=0;
            },
            (0,"endsolid") if saw_solid && count>0=>{saw_endsolid=true;},
            _=>return Err("Ungültige oder abgeschnittene ASCII-STL-Facetten".into()),
        }
    }
    if state!=0 || !saw_solid || !saw_endsolid || count==0 {
        return Err("ASCII-STL enthält keine vollständigen Facetten".into());
    }
    out[80..84].copy_from_slice(&(count as u32).to_le_bytes());
    Ok((out,count))
}

fn simplify_large_stl(bytes: &[u8], source_triangles: usize) -> Result<PreviewSource, String> {
    let mut min=[f64::INFINITY;3];let mut max=[f64::NEG_INFINITY;3];
    let mut triangle=[0.0f64;9];
    let read_triangle=|index:usize, out:&mut [f64;9]| {
        let start=84+index*50+12;
        for (j,position) in out.iter_mut().enumerate() {
            let at=start+j*4;
            *position=f32::from_le_bytes(bytes[at..at+4].try_into().unwrap()) as f64;
        }
    };
    for index in 0..source_triangles {
        read_triangle(index,&mut triangle);
        for (i,&value) in triangle.iter().enumerate() {
            if !value.is_finite() || value.abs()>1e9 {return Err("Ungültige STL-Koordinaten".into());}
            let axis=i%3;min[axis]=min[axis].min(value);max[axis]=max[axis].max(value);
        }
    }
    let dimensions=std::array::from_fn(|i| max[i]-min[i]);
    if dimensions.iter().all(|d|*d==0.0) {return Err("Modell besitzt keine Ausdehnung".into());}
    // Quality-first preview: choose the *finest* grid that stays under the
    // renderer budget. A fixed sequence of coarse grid sizes previously caused
    // severe faceting and could jump well below 150,000 preview triangles.
    //
    // All triangles mapped into the same cell share a vertex, unlike triangle
    // subsampling. This is still only a preview, not topology-proof remeshing.
    let mut lower=2i32;
    let mut upper=768i32;
    let mut best:Option<(i32,Vec<[[f32;3];3]>)>=None;
    for _ in 0..11 {
        if lower>upper {break;}
        let resolution=lower+(upper-lower)/2;
        let mut seen:HashSet<[[i32;3];3]>=HashSet::new();
        let mut triangles:Vec<[[f32;3];3]>=Vec::new();
        let mut too_many=false;
        for index in 0..source_triangles {
            read_triangle(index,&mut triangle);
            let mut cells=[[0i32;3];3];
            for v in 0..3 {
                for axis in 0..3 {
                    let span=dimensions[axis];
                    cells[v][axis]=if span==0.0 {0} else {
                        (((triangle[v*3+axis]-min[axis])/span*resolution as f64).round() as i32)
                            .clamp(0,resolution)
                    };
                }
            }
            if cells[0]==cells[1]||cells[1]==cells[2]||cells[0]==cells[2] {continue;}
            let mut canonical=cells;canonical.sort_unstable();
            if !seen.insert(canonical) {continue;}
            let output=std::array::from_fn(|v|std::array::from_fn(|axis|{
                (min[axis]+dimensions[axis]*cells[v][axis] as f64/resolution as f64) as f32
            }));
            let ab:[f64;3]=std::array::from_fn(|a|output[1][a] as f64-output[0][a] as f64);
            let ac:[f64;3]=std::array::from_fn(|a|output[2][a] as f64-output[0][a] as f64);
            let cross=[ab[1]*ac[2]-ab[2]*ac[1],ab[2]*ac[0]-ab[0]*ac[2],ab[0]*ac[1]-ab[1]*ac[0]];
            if cross.iter().map(|x|x*x).sum::<f64>() < 1e-22 {continue;}
            triangles.push(output);
            if triangles.len()>PREVIEW_TRIANGLE_TARGET {too_many=true;break;}
        }
        if too_many {
            // A finer grid is more expensive: search coarser.
            upper=resolution-1;
        }else{
            // Keep the most detailed result under budget and try finer.
            if !triangles.is_empty() && best.as_ref().is_none_or(|(_,prior)|triangles.len()>prior.len()) {
                best=Some((resolution,triangles));
            }
            lower=resolution+1;
        }
    }
    let (_resolution,triangles)=best.ok_or("Eine sichere vereinfachte Vorschau konnte nicht erzeugt werden")?;
    // Highly repetitive or degenerate meshes may not contain 150k distinct,
    // non-degenerate triangles after clustering. Avoid inventing triangles.
    if source_triangles>=PREVIEW_TRIANGLE_MIN && triangles.len()<PREVIEW_TRIANGLE_MIN {
        eprintln!("3db preview: source contains only {} distinct renderable triangles after clustering", triangles.len());
    }
    let mut compact=Vec::with_capacity(84+triangles.len()*50);
    compact.resize(80,0);
    compact.extend_from_slice(&(triangles.len() as u32).to_le_bytes());
    for tri in &triangles {
        compact.extend_from_slice(&[0u8;12]); // Recompute normals in WebGL.
        for point in tri {for coord in point{compact.extend_from_slice(&coord.to_le_bytes());}}
        compact.extend_from_slice(&[0u8;2]);
    }
    Ok(PreviewSource {
        format:"stl".into(),bytes:compact,documents:vec![],
        simplification:Some(SimplificationInfo{
            source_triangles,preview_triangles:triangles.len(),original_dimensions:dimensions
        })
    })
}

pub fn read(base: &Path, relative: &str) -> Result<PreviewSource, String> {
    let path = resolve_file(base, relative)?;
    let extension = path.extension().and_then(|s| s.to_str()).unwrap_or("").to_ascii_lowercase();
    if !["stl", "3mf", "obj"].contains(&extension.as_str()) { return Err("Nur STL, 3MF und OBJ werden unterstützt".into()); }
    let mut file = fs::File::open(path).map_err(|e| e.to_string())?;
    let size=file.metadata().map_err(|e| e.to_string())?.len();
    // Large binary STL is decimated on a Rust blocking worker before IPC.
    // Other formats retain their strict 24 MiB read cap for now.
    if extension=="stl" {
        if size>MAX_STL_SOURCE {return Err("STL überschreitet das sichere Vorschau-Limit von 160 MiB".into());}
        let mut bytes=Vec::new();
        (&mut file).take(MAX_STL_SOURCE+1).read_to_end(&mut bytes).map_err(|e|e.to_string())?;
        if bytes.len() as u64>MAX_STL_SOURCE {return Err("STL-Datei ist zu groß".into());}
        if let Some(triangles)=binary_stl_triangles(&bytes)? {
            if triangles>DIRECT_TRIANGLE_LIMIT {
                return simplify_large_stl(&bytes,triangles);
            }
        }
        if size>MAX_FILE {
            // ASCII STL can be far larger than binary STL containing identical
            // geometry. Normalize on the blocking Rust worker before IPC.
            let (binary,triangles)=convert_ascii_stl_for_preview(&bytes)?;
            if triangles>DIRECT_TRIANGLE_LIMIT {
                return simplify_large_stl(&binary,triangles);
            }
            return Ok(PreviewSource{format:extension,bytes:binary,documents:vec![],simplification:None});
        }
        return Ok(PreviewSource{format:extension,bytes,documents:vec![],simplification:None});
    }
    let limit=if extension=="3mf" { MAX_3MF_ARCHIVE } else {MAX_FILE};
    if size>limit {return Err("Modell überschreitet das Dateilimit der Vorschau".into());}
    let mut bytes=Vec::new();
    (&mut file).take(limit+1).read_to_end(&mut bytes).map_err(|e|e.to_string())?;
    if bytes.len() as u64>limit {return Err("Modelldatei ist zu groß".into());}
    if extension!="3mf" {return Ok(PreviewSource{format:extension,bytes,documents:vec![],simplification:None});}
    let documents=archive_documents(std::io::Cursor::new(bytes))?;
    Ok(PreviewSource{format:extension,bytes:vec![],documents,simplification:None})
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
    // Compare the parsed entry count to the end-of-central-directory count before
    // trusting the archive, including when a reader coalesces duplicate names.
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
        let path = entry.name().map_err(|_| "Ungültiger interner 3MF-Pfad")?.into_owned();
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
    use sha2::Digest;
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
    fn high_polygon_binary_stl_creates_bounded_readonly_preview() {
        let count = 320_000usize;
        let mut bytes=vec![0u8;84+count*50];
        bytes[80..84].copy_from_slice(&(count as u32).to_le_bytes());
        for i in 0..count {
            let x=(i%800) as f32 * 0.01;
            let y=(i/800) as f32 * 0.01;
            let pts=[x,y,0.0,x+0.01,y,0.0,x,y+0.01,0.0];
            for (j,p) in pts.iter().enumerate() {
                let pos=84+i*50+12+j*4;
                bytes[pos..pos+4].copy_from_slice(&p.to_le_bytes());
            }
        }
        let source_copy=bytes.clone();
        let preview=simplify_large_stl(&bytes,count).unwrap();
        assert_eq!(bytes,source_copy,"source bytes must not be changed");
        assert!(preview.bytes.len()<bytes.len());
        let meta=preview.simplification.as_ref().unwrap();
        assert_eq!(meta.source_triangles,count);
        assert!(meta.preview_triangles>=PREVIEW_TRIANGLE_MIN && meta.preview_triangles<=PREVIEW_TRIANGLE_TARGET, "quality target not met: {} triangles", meta.preview_triangles);
        assert_eq!(binary_stl_triangles(&preview.bytes).unwrap(),Some(meta.preview_triangles));
        assert!(meta.original_dimensions[0]>7.9);
    }
    #[test]
    fn large_ascii_stl_reuses_binary_simplification_without_editing_input() {
        let count=305_000usize;
        let mut ascii=Vec::<u8>::with_capacity(65_000_000);
        ascii.extend_from_slice(b"solid large\n");
        for i in 0..count {
            let x=(i%1000) as f32 / 10.0;
            let y=(i/1000) as f32 / 10.0;
            ascii.extend_from_slice(format!(
                "facet normal 0 0 1\nouter loop\nvertex {x} {y} 0\nvertex {} {y} 0\nvertex {x} {} 0\nendloop\nendfacet\n",
                x+0.1,y+0.1
            ).as_bytes());
        }
        ascii.extend_from_slice(b"endsolid large\n");
        assert!(ascii.len() as u64>MAX_FILE);
        let before=sha2::Sha256::digest(&ascii);
        let (binary,n)=convert_ascii_stl_for_preview(&ascii).unwrap();
        assert_eq!(n,count);
        assert_eq!(binary_stl_triangles(&binary).unwrap(),Some(count));
        let preview=simplify_large_stl(&binary,n).unwrap();
        assert!(preview.simplification.unwrap().preview_triangles<=PREVIEW_TRIANGLE_TARGET);
        assert_eq!(before,sha2::Sha256::digest(&ascii));
    }
    #[test]
    fn large_ascii_stl_rejects_bad_facets_and_nonfinite_coordinates() {
        for invalid in [
            "solid test\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nendsolid test",
            "solid test\nfacet normal 0 0 1\nouter loop\nvertex NaN 0 0\nvertex 1 0 0\nvertex 0 1 0\nendloop\nendfacet\nendsolid test",
            "solid test\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 1 0 0\nvertex 0 1 0\nendloop\nendfacet"
        ] {
            assert!(convert_ascii_stl_for_preview(invalid.as_bytes()).is_err());
        }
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
