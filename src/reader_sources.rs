use serde_json::{json, Value};
use std::collections::HashSet;
use std::process::Command;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x08000000;

fn no_window(cmd: &mut Command) {
    #[cfg(windows)]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
}

fn curl_get(url: &str, timeout_secs: u32) -> Option<String> {
    let mut cmd = Command::new("curl");
    cmd.args([
        "-g",
        "-sS",
        "-L",
        "--ssl-no-revoke",
        "--max-time",
        &timeout_secs.to_string(),
        "--connect-timeout",
        "6",
        "-H",
        "User-Agent: Koma/1.0 (Desktop Manga Reader)",
        url,
    ]);
    no_window(&mut cmd);
    let out = cmd.output().ok()?;
    if !out.status.success() {
        return None;
    }
    String::from_utf8(out.stdout).ok()
}

fn normalize_tokens(s: &str) -> Vec<String> {
    s.to_lowercase()
        .replace('-', " ")
        .replace('_', " ")
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c.is_whitespace() { c } else { ' ' })
        .collect::<String>()
        .split_whitespace()
        .filter(|w| w.len() > 1 || w.chars().all(|c| c.is_ascii_digit()))
        .map(|w| w.to_string())
        .collect()
}

fn title_match_score(query: &str, candidate: &str) -> i32 {
    let qt = normalize_tokens(query);
    let ct = normalize_tokens(candidate);
    if qt.is_empty() || ct.is_empty() {
        return 0;
    }
    let q_joined = qt.join(" ");
    let c_joined = ct.join(" ");
    if q_joined == c_joined {
        return 1000;
    }
    if q_joined.replace(' ', "") == c_joined.replace(' ', "") {
        return 950;
    }
    let q_set: HashSet<&String> = qt.iter().collect();
    let c_set: HashSet<&String> = ct.iter().collect();
    let shared = q_set.intersection(&c_set).count() as i32;
    if shared == 0 {
        return 0;
    }
    let union = q_set.union(&c_set).count().max(1) as i32;
    let mut score = (shared * 500) / union;
    if c_joined.starts_with(&q_joined) || q_joined.starts_with(&c_joined) {
        score += 180;
    }
    // Mild penalty for spin-offs / fan colored / anthology when base title didn't ask for them
    for bad in ["colored", "anthology", "doujinshi", "parody", "spin", "4-koma", "novel"] {
        if c_joined.contains(bad) && !q_joined.contains(bad) {
            score -= 120;
        }
    }
    score
}

fn extract_chapter_number(label: &str) -> String {
    let lower = label.to_lowercase();
    for key in ["chapter ", "ch. ", "ch ", "episode ", "ep. ", "ep ", "#"] {
        if let Some(pos) = lower.find(key) {
            let rest = &label[pos + key.len()..];
            let num: String = rest
                .chars()
                .skip_while(|c| c.is_whitespace())
                .take_while(|c| c.is_ascii_digit() || *c == '.')
                .collect();
            let cleaned = num.trim_matches('.').to_string();
            if !cleaned.is_empty() {
                return cleaned;
            }
        }
    }
    let fallback: String = label
        .chars()
        .skip_while(|c| !c.is_ascii_digit())
        .take_while(|c| c.is_ascii_digit() || *c == '.')
        .collect();
    let cleaned = fallback.trim_matches('.').to_string();
    if cleaned.is_empty() {
        label.trim().to_string()
    } else {
        cleaned
    }
}

fn parse_ch_float(s: &str) -> f64 {
    s.parse::<f64>().unwrap_or(0.0)
}

fn decode_html_basic(s: &str) -> String {
    s.replace("&amp;", "&")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&#x27;", "'")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .trim()
        .to_string()
}

/* ==================== WEEBCENTRAL PROVIDER (PRIMARY FALLBACK) ==================== */

fn weebcentral_find_series(candidates: &[String]) -> Option<(String, String)> {
    let mut best: Option<(i32, String, String)> = None;
    for q in candidates {
        let trimmed = q.trim();
        if trimmed.len() < 2 {
            continue;
        }
        let url = format!(
            "https://weebcentral.com/search/data?text={}&sort=Best%20Match&order=Descending&official=Any&anime=Any&adult=Any&display_mode=Full%20Display",
            crate::mangadex::url_encode(trimmed)
        );
        let Some(html) = curl_get(&url, 10) else {
            continue;
        };

        let mut pos = 0usize;
        let mut seen_ids: HashSet<String> = HashSet::new();
        while let Some(rel) = html[pos..].find("/series/") {
            let start = pos + rel + 8;
            let rest = &html[start..];
            let Some(slash) = rest.find('/') else { break };
            let sid = &rest[..slash];
            let after_slash = &rest[slash + 1..];
            let end_q = after_slash.find('"').or_else(|| after_slash.find('\'')).unwrap_or(0);
            if sid.len() >= 10 && sid.chars().all(|c| c.is_ascii_alphanumeric()) && end_q > 0 {
                if seen_ids.insert(sid.to_string()) {
                    let slug = &after_slash[..end_q];
                    let slug_clean = slug.replace('-', " ");
                    let sc = title_match_score(trimmed, &slug_clean);
                    if sc >= 160 {
                        let better = best.as_ref().map(|b| sc > b.0).unwrap_or(true);
                        if better {
                            best = Some((sc, sid.to_string(), slug_clean));
                        }
                    }
                }
            }
            pos = start + slash + 1;
            if pos >= html.len() {
                break;
            }
        }
        if best.as_ref().map(|b| b.0 >= 500).unwrap_or(false) {
            break;
        }
    }
    best.map(|(_, id, name)| (id, name))
}

fn weebcentral_get_chapters(candidates: &[String], order: &str) -> Option<Vec<Value>> {
    let (series_id, _series_name) = weebcentral_find_series(candidates)?;
    let url = format!("https://weebcentral.com/series/{series_id}/full-chapter-list");
    let html = curl_get(&url, 12)?;

    let mut chapters: Vec<Value> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();
    let mut pos = 0usize;

    while let Some(rel) = html[pos..].find("/chapters/") {
        let start = pos + rel + 10;
        let rest = &html[start..];
        let id_end = rest
            .find(|c: char| !c.is_ascii_alphanumeric())
            .unwrap_or(0);
        if id_end >= 10 {
            let cid = &rest[..id_end];
            if seen.insert(cid.to_string()) {
                let window = &rest[id_end..(id_end + 900).min(rest.len())];
                let mut label = String::new();
                if let Some(sp) = window.find("<span class=\"\">") {
                    let s_start = sp + 15;
                    if let Some(sp_end) = window[s_start..].find("</span>") {
                        label = decode_html_basic(&window[s_start..s_start + sp_end]);
                    }
                }
                if !label.is_empty() {
                    let ch_num = extract_chapter_number(&label);
                    let extra_title = if label.eq_ignore_ascii_case(&format!("Chapter {ch_num}")) {
                        String::new()
                    } else {
                        label.clone()
                    };
                    chapters.push(json!({
                        "id": format!("wc:{cid}"),
                        "chapter": ch_num,
                        "volume": "",
                        "title": extra_title,
                        "pages": 20,
                        "language": "en",
                        "group": "WeebCentral HD",
                        "source": "WeebCentral",
                        "published": "",
                        "isDuplicate": false,
                    }));
                }
            }
        }
        pos = start + id_end.max(1);
        if pos >= html.len() {
            break;
        }
    }

    if chapters.is_empty() {
        return None;
    }

    // WeebCentral lists latest -> oldest by default
    if order != "desc" {
        chapters.reverse();
    }
    Some(chapters)
}

pub fn weebcentral_get_pages(raw_id: &str) -> Result<Value, String> {
    let cid = raw_id.trim_start_matches("wc:").trim();
    if cid.is_empty() {
        return Err("Missing WeebCentral chapter ID".to_string());
    }
    let url = format!(
        "https://weebcentral.com/chapters/{cid}/images?is_prev=False&current_page=1&reading_style=long_strip"
    );
    let html = curl_get(&url, 14).ok_or_else(|| "Could not fetch chapter pages from WeebCentral.".to_string())?;

    let mut pages: Vec<String> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();
    let mut pos = 0usize;
    while let Some(rel) = html[pos..].find("<img") {
        let tag_start = pos + rel;
        let Some(tag_end_rel) = html[tag_start..].find('>') else { break };
        let tag = &html[tag_start..tag_start + tag_end_rel];
        if let Some(src_pos) = tag.find("src=\"") {
            let s = src_pos + 5;
            if let Some(e) = tag[s..].find('"') {
                let u = tag[s..s + e].trim();
                if (u.starts_with("https://") || u.starts_with("http://"))
                    && !u.contains("/static/")
                    && !u.contains("brand")
                    && !u.contains("logo")
                    && seen.insert(u.to_string())
                {
                    pages.push(u.to_string());
                }
            }
        }
        pos = tag_start + tag_end_rel + 1;
        if pos >= html.len() {
            break;
        }
    }

    if pages.is_empty() {
        return Err("No pages returned for this WeebCentral chapter.".to_string());
    }
    Ok(json!({
        "ok": true,
        "chapterId": format!("wc:{cid}"),
        "source": "WeebCentral",
        "count": pages.len(),
        "dataSaver": false,
        "pages": pages,
    }))
}

/* ==================== MANGAPILL PROVIDER (SECONDARY FALLBACK) ==================== */

fn mangapill_find_series(candidates: &[String]) -> Option<String> {
    let mut best: Option<(i32, String)> = None;
    for q in candidates {
        let trimmed = q.trim();
        if trimmed.len() < 2 {
            continue;
        }
        let url = format!(
            "https://mangapill.com/search?q={}",
            crate::mangadex::url_encode(trimmed)
        );
        let Some(html) = curl_get(&url, 10) else {
            continue;
        };
        let mut pos = 0usize;
        let mut seen: HashSet<String> = HashSet::new();
        while let Some(rel) = html[pos..].find("href=\"/manga/") {
            let start = pos + rel + 6;
            let Some(end_q) = html[start..].find('"') else { break };
            let path = &html[start..start + end_q];
            if seen.insert(path.to_string()) {
                let slug = path.rsplit('/').next().unwrap_or("").replace('-', " ");
                let sc = title_match_score(trimmed, &slug);
                if sc >= 160 {
                    let better = best.as_ref().map(|b| sc > b.0).unwrap_or(true);
                    if better {
                        best = Some((sc, path.to_string()));
                    }
                }
            }
            pos = start + end_q + 1;
            if pos >= html.len() {
                break;
            }
        }
        if best.as_ref().map(|b| b.0 >= 500).unwrap_or(false) {
            break;
        }
    }
    best.map(|(_, p)| p)
}

fn mangapill_get_chapters(candidates: &[String], order: &str) -> Option<Vec<Value>> {
    let path = mangapill_find_series(candidates)?;
    let url = format!("https://mangapill.com{path}");
    let html = curl_get(&url, 12)?;

    let mut chapters: Vec<Value> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();
    let mut pos = 0usize;
    while let Some(rel) = html[pos..].find("href=\"/chapters/") {
        let start = pos + rel + 6;
        let Some(end_q) = html[start..].find('"') else { break };
        let ch_path = &html[start..start + end_q];
        if seen.insert(ch_path.to_string()) {
            let after = &html[start + end_q..];
            let label = if let Some(gt) = after.find('>') {
                let txt_start = gt + 1;
                if let Some(close) = after[txt_start..].find("</a>") {
                    decode_html_basic(&after[txt_start..txt_start + close])
                } else {
                    String::new()
                }
            } else {
                String::new()
            };
            let ch_num = extract_chapter_number(if label.is_empty() { ch_path } else { &label });
            chapters.push(json!({
                "id": format!("mp:{ch_path}"),
                "chapter": ch_num,
                "volume": "",
                "title": "",
                "pages": 20,
                "language": "en",
                "group": "MangaPill HD",
                "source": "MangaPill",
                "published": "",
                "isDuplicate": false,
            }));
        }
        pos = start + end_q + 1;
        if pos >= html.len() {
            break;
        }
    }

    if chapters.is_empty() {
        return None;
    }

    chapters.sort_by(|a, b| {
        let na = parse_ch_float(a.get("chapter").and_then(|v| v.as_str()).unwrap_or("0"));
        let nb = parse_ch_float(b.get("chapter").and_then(|v| v.as_str()).unwrap_or("0"));
        if order == "desc" {
            nb.partial_cmp(&na).unwrap_or(std::cmp::Ordering::Equal)
        } else {
            na.partial_cmp(&nb).unwrap_or(std::cmp::Ordering::Equal)
        }
    });
    Some(chapters)
}

pub fn mangapill_get_pages(raw_id: &str) -> Result<Value, String> {
    let path = raw_id.trim_start_matches("mp:").trim();
    if !path.starts_with("/chapters/") {
        return Err("Invalid MangaPill chapter path".to_string());
    }
    let url = format!("https://mangapill.com{path}");
    let html = curl_get(&url, 14).ok_or_else(|| "Could not fetch chapter pages from MangaPill.".to_string())?;

    let mut pages: Vec<String> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();
    let mut pos = 0usize;
    while let Some(rel) = html[pos..].find("data-src=\"") {
        let start = pos + rel + 10;
        let Some(end_q) = html[start..].find('"') else { break };
        let u = html[start..start + end_q].trim();
        if (u.starts_with("https://") || u.starts_with("http://")) && seen.insert(u.to_string()) {
            pages.push(u.to_string());
        }
        pos = start + end_q + 1;
        if pos >= html.len() {
            break;
        }
    }

    if pages.is_empty() {
        return Err("No pages returned for this MangaPill chapter.".to_string());
    }
    Ok(json!({
        "ok": true,
        "chapterId": format!("mp:{path}"),
        "source": "MangaPill",
        "count": pages.len(),
        "dataSaver": false,
        "pages": pages,
    }))
}

/* ==================== UNIFIED 3-TIER SMART READER ROUTER ==================== */

pub fn get_chapters_smart(
    manga_id: &str,
    title: &str,
    alt_titles: &[String],
    lang: &str,
    order: &str,
    offset: u32,
    limit: u32,
) -> Result<Value, String> {
    // Tier 1: MangaDex native API (fast, rich metadata & volumes)
    let md_res = crate::mangadex::get_manga_chapters(manga_id, lang, order, offset, limit);
    let md_chapters = md_res
        .as_ref()
        .ok()
        .and_then(|v| v.get("chapters"))
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();

    let wants_english = lang.is_empty() || lang.eq_ignore_ascii_case("en") || lang.eq_ignore_ascii_case("all");

    // If MangaDex has readable chapters (>= 3, or non-English requested), use MangaDex immediately
    if !md_chapters.is_empty() && (!wants_english || md_chapters.len() >= 3) {
        if let Ok(mut ok_val) = md_res {
            ok_val["source"] = json!("MangaDex");
            return Ok(ok_val);
        }
    }

    // Build candidate title list for fallback lookup (primary title + MangaDex altTitles)
    let mut candidates: Vec<String> = Vec::new();
    let mut seen_q: HashSet<String> = HashSet::new();
    if !title.trim().is_empty() && seen_q.insert(title.trim().to_lowercase()) {
        candidates.push(title.trim().to_string());
    }
    for a in alt_titles {
        let t = a.trim();
        if !t.is_empty() && seen_q.insert(t.to_lowercase()) {
            candidates.push(t.to_string());
        }
    }

    if wants_english && !candidates.is_empty() {
        // Tier 2: WeebCentral HD Official & Full Chapters
        if let Some(wc_chs) = weebcentral_get_chapters(&candidates, order) {
            if wc_chs.len() > md_chapters.len() {
                let total = wc_chs.len();
                return Ok(json!({
                    "ok": true,
                    "source": "WeebCentral",
                    "total": total,
                    "offset": 0,
                    "limit": total,
                    "chapters": wc_chs,
                }));
            }
        }
        // Tier 3: MangaPill Mirror Fallback
        if let Some(mp_chs) = mangapill_get_chapters(&candidates, order) {
            if mp_chs.len() > md_chapters.len() {
                let total = mp_chs.len();
                return Ok(json!({
                    "ok": true,
                    "source": "MangaPill",
                    "total": total,
                    "offset": 0,
                    "limit": total,
                    "chapters": mp_chs,
                }));
            }
        }
    }

    // Otherwise return whatever MangaDex had (even if 1-2 chapters or empty)
    match md_res {
        Ok(mut v) => {
            v["source"] = json!("MangaDex");
            Ok(v)
        }
        Err(e) => Err(e),
    }
}

pub fn get_chapter_pages_smart(chapter_id: &str, data_saver: bool) -> Result<Value, String> {
    let cid = chapter_id.trim();
    if cid.starts_with("wc:") {
        weebcentral_get_pages(cid)
    } else if cid.starts_with("mp:") {
        mangapill_get_pages(cid)
    } else {
        crate::mangadex::get_chapter_pages(cid, data_saver)
    }
}

/// Scans a list of saved manga summaries in parallel batches to find the latest readable chapter for each.
pub fn check_saved_updates(items: Vec<Value>) -> Value {
    let mut updates: Vec<Value> = Vec::new();
    let capped: Vec<Value> = items.into_iter().take(24).collect();

    for chunk in capped.chunks(4) {
        let mut handles = Vec::new();
        for item in chunk {
            let it = item.clone();
            handles.push(std::thread::spawn(move || {
                let id = it.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
                let title = it.get("title").and_then(|v| v.as_str()).unwrap_or("").to_string();
                let alts: Vec<String> = it
                    .get("altTitles")
                    .and_then(|v| v.as_array())
                    .map(|a| a.iter().filter_map(|x| x.as_str().map(|s| s.to_string())).collect())
                    .unwrap_or_default();
                let cover = it
                    .get("coverThumb")
                    .or_else(|| it.get("coverLarge"))
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string();
                if id.is_empty() || title.is_empty() {
                    return None;
                }
                let res = get_chapters_smart(&id, &title, &alts, "en", "desc", 0, 5).ok()?;
                let source = res.get("source").and_then(|v| v.as_str()).unwrap_or("MangaDex").to_string();
                let latest = res.get("chapters").and_then(|v| v.as_array()).and_then(|a| a.first()).cloned()?;
                Some(json!({
                    "mangaId": id,
                    "title": title,
                    "cover": cover,
                    "source": source,
                    "latestChapter": latest,
                }))
            }));
        }
        for h in handles {
            if let Ok(Some(u)) = h.join() {
                updates.push(u);
            }
        }
    }

    json!({
        "ok": true,
        "count": updates.len(),
        "updates": updates,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scores_titles_and_extracts_chapter_numbers() {
        assert!(title_match_score("Kagurabachi", "Kagurabachi") >= 1000);
        assert!(title_match_score("One-Punch Man", "Onepunch Man") > 200);
        assert!(
            title_match_score("Solo Leveling", "Solo Leveling")
                > title_match_score("Solo Leveling", "Solo Leveling Anthology")
        );
        assert_eq!(extract_chapter_number("Chapter 143"), "143");
        assert_eq!(extract_chapter_number("Episode 12.5"), "12.5");
        assert_eq!(extract_chapter_number("Chapter 1"), "1");
    }
}
