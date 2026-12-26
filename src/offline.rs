use serde_json::{json, Value};
use std::fs;
use std::path::{Path, PathBuf};

pub fn sanitize_id(raw: &str) -> String {
    let s: String = raw
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                '_'
            }
        })
        .collect();
    if s.is_empty() {
        "chapter".to_string()
    } else if s.len() > 96 {
        s[..96].to_string()
    } else {
        s
    }
}

pub fn downloads_root(base_dir: &Path) -> PathBuf {
    let dir = base_dir.join("downloads");
    let _ = fs::create_dir_all(&dir);
    dir
}

pub fn chapter_dir(base_dir: &Path, chapter_id: &str) -> PathBuf {
    downloads_root(base_dir).join(sanitize_id(chapter_id))
}

fn detect_mime(bytes: &[u8]) -> &'static str {
    if bytes.starts_with(b"\x89PNG") {
        "image/png"
    } else if bytes.starts_with(b"RIFF") && bytes.len() > 12 && &bytes[8..12] == b"WEBP" {
        "image/webp"
    } else if bytes.starts_with(b"GIF8") {
        "image/gif"
    } else {
        "image/jpeg"
    }
}

/// Downloads all pages of a chapter (from MangaDex, WeebCentral, or MangaPill) to local disk in parallel batches.
pub fn download_chapter(
    base_dir: &Path,
    manga_id: &str,
    manga_title: &str,
    manga_cover: &str,
    chapter_id: &str,
    chapter_num: &str,
    data_saver: bool,
) -> Result<Value, String> {
    let pages_res = crate::reader_sources::get_chapter_pages_smart(chapter_id, data_saver)?;
    let page_urls: Vec<String> = pages_res
        .get("pages")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|x| x.as_str().map(|s| s.to_string()))
                .collect()
        })
        .unwrap_or_default();

    if page_urls.is_empty() {
        return Err("No pages available to download for this chapter.".to_string());
    }

    let safe_id = sanitize_id(chapter_id);
    let dir = downloads_root(base_dir).join(&safe_id);
    let _ = fs::create_dir_all(&dir);

    let mut saved_count: usize = 0;
    let mut total_bytes: u64 = 0;

    // Fetch 4 pages concurrently per batch for fast, reliable downloads
    for (chunk_idx, chunk) in page_urls.chunks(4).enumerate() {
        let mut handles = Vec::new();
        for (j, url) in chunk.iter().enumerate() {
            let idx = chunk_idx * 4 + j;
            let u = url.clone();
            handles.push(std::thread::spawn(move || {
                (idx, crate::mangadex::fetch_proxied_image(&u))
            }));
        }
        for h in handles {
            if let Ok((idx, Ok((_mime, bytes)))) = h.join() {
                let p = dir.join(format!("{idx:04}.img"));
                if fs::write(&p, &bytes).is_ok() {
                    saved_count += 1;
                    total_bytes += bytes.len() as u64;
                }
            }
        }
    }

    if saved_count == 0 {
        let _ = fs::remove_dir_all(&dir);
        return Err("Failed to save chapter pages to disk.".to_string());
    }

    let now_ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);

    let meta = json!({
        "mangaId": manga_id,
        "mangaTitle": manga_title,
        "mangaCover": manga_cover,
        "chapterId": chapter_id,
        "safeId": safe_id,
        "chapterNum": chapter_num,
        "pageCount": saved_count,
        "totalPages": page_urls.len(),
        "bytes": total_bytes,
        "downloadedAt": now_ms,
    });
    let _ = fs::write(dir.join("meta.json"), serde_json::to_string_pretty(&meta).unwrap_or_default());

    Ok(json!({
        "ok": true,
        "item": meta,
    }))
}

pub fn list_downloads(base_dir: &Path) -> Value {
    let root = downloads_root(base_dir);
    let mut items: Vec<Value> = Vec::new();
    let mut total_bytes: u64 = 0;

    if let Ok(rd) = fs::read_dir(&root) {
        for entry in rd.flatten() {
            let p = entry.path();
            if !p.is_dir() {
                continue;
            }
            let meta_path = p.join("meta.json");
            if let Ok(raw) = fs::read_to_string(&meta_path) {
                if let Ok(v) = serde_json::from_str::<Value>(&raw) {
                    total_bytes += v.get("bytes").and_then(|x| x.as_u64()).unwrap_or(0);
                    items.push(v);
                }
            }
        }
    }

    items.sort_by(|a, b| {
        let ta = a.get("downloadedAt").and_then(|v| v.as_u64()).unwrap_or(0);
        let tb = b.get("downloadedAt").and_then(|v| v.as_u64()).unwrap_or(0);
        tb.cmp(&ta)
    });

    json!({
        "ok": true,
        "count": items.len(),
        "totalBytes": total_bytes,
        "items": items,
    })
}

pub fn delete_download(base_dir: &Path, chapter_id: &str) -> Result<Value, String> {
    let dir = chapter_dir(base_dir, chapter_id);
    if dir.is_dir() {
        fs::remove_dir_all(&dir).map_err(|e| e.to_string())?;
    }
    Ok(json!({ "ok": true }))
}

pub fn get_offline_pages_meta(base_dir: &Path, chapter_id: &str) -> Option<Value> {
    let dir = chapter_dir(base_dir, chapter_id);
    let raw = fs::read_to_string(dir.join("meta.json")).ok()?;
    let meta: Value = serde_json::from_str(&raw).ok()?;
    let safe_id = meta.get("safeId").and_then(|v| v.as_str())?.to_string();

    let mut page_files: Vec<usize> = Vec::new();
    if let Ok(rd) = fs::read_dir(&dir) {
        for e in rd.flatten() {
            let nm = e.file_name().to_string_lossy().to_string();
            if let Some(stem) = nm.strip_suffix(".img") {
                if let Ok(idx) = stem.parse::<usize>() {
                    page_files.push(idx);
                }
            }
        }
    }
    page_files.sort_unstable();
    if page_files.is_empty() {
        return None;
    }

    let pages: Vec<String> = page_files
        .iter()
        .map(|idx| format!("offline://{safe_id}/{idx:04}"))
        .collect();

    Some(json!({
        "ok": true,
        "chapterId": chapter_id,
        "source": "Offline",
        "offline": true,
        "count": pages.len(),
        "pages": pages,
    }))
}

pub fn read_offline_page(base_dir: &Path, safe_id: &str, page_stem: &str) -> Option<(String, Vec<u8>)> {
    // Strictly prevent path traversal
    if !safe_id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
        || !page_stem.chars().all(|c| c.is_ascii_digit())
    {
        return None;
    }
    let path = downloads_root(base_dir)
        .join(safe_id)
        .join(format!("{page_stem}.img"));
    let bytes = fs::read(&path).ok()?;
    Some((detect_mime(&bytes).to_string(), bytes))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitizes_chapter_ids_safely() {
        assert_eq!(sanitize_id("wc:01JC54EVFF69"), "wc_01JC54EVFF69");
        assert_eq!(sanitize_id("mp:/chapters/4080-1/ch-1"), "mp__chapters_4080-1_ch-1");
        assert!(!sanitize_id("../etc/passwd").contains('.'));
        assert!(!sanitize_id("../etc/passwd").contains('/'));
    }
}
