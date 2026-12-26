use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::process::Command;
use std::sync::Mutex;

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

pub fn url_encode(s: &str) -> String {
    let mut out = String::with_capacity(s.len() * 2);
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(b as char);
            }
            b' ' => out.push_str("%20"),
            _ => out.push_str(&format!("%{:02X}", b)),
        }
    }
    out
}

fn curl_get_text(url: &str, timeout_secs: u32) -> Option<String> {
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
        "-H",
        "Accept: application/json",
        url,
    ]);
    no_window(&mut cmd);
    let out = cmd.output().ok()?;
    if !out.status.success() {
        return None;
    }
    String::from_utf8(out.stdout).ok()
}

// Bounded in-memory image cache for instant 0ms cover reloads
static IMG_CACHE: std::sync::OnceLock<Mutex<HashMap<String, (String, Vec<u8>)>>> =
    std::sync::OnceLock::new();

fn img_cache() -> &'static Mutex<HashMap<String, (String, Vec<u8>)>> {
    IMG_CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

pub fn fetch_proxied_image(url: &str) -> Result<(String, Vec<u8>), String> {
    let trimmed = url.trim();
    if !(trimmed.starts_with("https://") || trimmed.starts_with("http://")) {
        return Err("Invalid image URL".to_string());
    }
    let is_cover = trimmed.contains("uploads.mangadex.org/covers/")
        || trimmed.contains("covers.openlibrary.org/")
        || trimmed.contains("s4.anilist.co/");
    if is_cover {
        if let Ok(guard) = img_cache().lock() {
            if let Some(hit) = guard.get(trimmed) {
                return Ok(hit.clone());
            }
        }
    }

    let mut args: Vec<String> = vec![
        "-g".to_string(),
        "-sS".to_string(),
        "-f".to_string(),
        "-L".to_string(),
        "--ssl-no-revoke".to_string(),
        "--max-time".to_string(),
        "20".to_string(),
        "--connect-timeout".to_string(),
        "6".to_string(),
        "-H".to_string(),
        "User-Agent: Koma/1.0 (Desktop Manga Reader)".to_string(),
        "-H".to_string(),
        "Accept: image/avif,image/webp,image/apng,image/*,*/*;q=0.8".to_string(),
    ];
    let lower_u = trimmed.to_lowercase();
    if lower_u.contains("lowee.us")
        || lower_u.contains("planeptune.us")
        || lower_u.contains("compsci88.com")
        || lower_u.contains("weebcentral.com")
        || lower_u.contains("mangasee")
        || lower_u.contains("manga4life")
        || lower_u.contains("hot.leanbox.us")
        || lower_u.contains("temp.compsci88")
    {
        args.push("-H".to_string());
        args.push("Referer: https://weebcentral.com/".to_string());
    } else if lower_u.contains("readdetectiveconan.com") || lower_u.contains("mangapill.com") {
        args.push("-H".to_string());
        args.push("Referer: https://mangapill.com/".to_string());
    }
    args.push(trimmed.to_string());

    let mut bytes: Vec<u8> = Vec::new();
    for attempt in 0..2 {
        let mut cmd = Command::new("curl");
        cmd.args(&args);
        no_window(&mut cmd);
        if let Ok(out) = cmd.output() {
            if out.status.success() && out.stdout.len() >= 300 {
                bytes = out.stdout;
                break;
            }
        }
        if attempt == 0 {
            std::thread::sleep(std::time::Duration::from_millis(250));
        }
    }
    if bytes.len() < 300 {
        return Err("Could not fetch image".to_string());
    }
    if bytes.starts_with(b"<") || bytes.starts_with(b"<!") {
        return Err("Upstream returned HTML instead of image".to_string());
    }
    let mime = if bytes.starts_with(b"\x89PNG") {
        "image/png"
    } else if bytes.starts_with(b"RIFF") && bytes.len() > 12 && &bytes[8..12] == b"WEBP" {
        "image/webp"
    } else if bytes.starts_with(b"GIF8") {
        "image/gif"
    } else if bytes.starts_with(b"\xFF\xD8\xFF") {
        "image/jpeg"
    } else if bytes.len() > 12 && &bytes[4..8] == b"ftyp" {
        "image/avif"
    } else {
        return Err("Upstream did not return a valid image".to_string());
    }
    .to_string();

    if is_cover && bytes.len() < 450_000 {
        if let Ok(mut guard) = img_cache().lock() {
            if guard.len() > 220 {
                guard.clear();
            }
            guard.insert(trimmed.to_string(), (mime.clone(), bytes.clone()));
        }
    }
    Ok((mime, bytes))
}

static VOL_COVER_CACHE: std::sync::OnceLock<Mutex<HashMap<String, HashMap<u64, String>>>> =
    std::sync::OnceLock::new();

fn vol_cover_cache() -> &'static Mutex<HashMap<String, HashMap<u64, String>>> {
    VOL_COVER_CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Fetches real official per-volume covers from MangaDex for any manga series title.
/// Key 0 stores the series primary cover; keys 1..N store exact official volume covers.
pub fn fetch_volume_covers_by_title(title: &str) -> HashMap<u64, String> {
    let base = title
        .split([',', ':', '('])
        .next()
        .unwrap_or(title)
        .trim();
    let base_clean = if let Some(idx) = base.to_lowercase().find(" vol") {
        base[..idx].trim()
    } else {
        base
    };
    if base_clean.len() < 2 {
        return HashMap::new();
    }
    let key = base_clean.to_lowercase();
    if let Ok(guard) = vol_cover_cache().lock() {
        if let Some(hit) = guard.get(&key) {
            return hit.clone();
        }
    }

    let mut map: HashMap<u64, String> = HashMap::new();
    let search_url = format!(
        "https://api.mangadex.org/manga?title={}&limit=3&includes[]=cover_art&order[followedCount]=desc",
        url_encode(base_clean)
    );
    if let Some(raw) = curl_get_text(&search_url, 8) {
        if let Ok(parsed) = serde_json::from_str::<Value>(&raw) {
            if let Some(first) = parsed.pointer("/data/0") {
                if let Some(mid) = first.get("id").and_then(|v| v.as_str()) {
                    if let Some(rels) = first.get("relationships").and_then(|v| v.as_array()) {
                        for r in rels {
                            if r.get("type").and_then(|v| v.as_str()) == Some("cover_art") {
                                if let Some(fname) = r.pointer("/attributes/fileName").and_then(|v| v.as_str()) {
                                    map.insert(0, format!("https://uploads.mangadex.org/covers/{mid}/{fname}.256.jpg"));
                                    break;
                                }
                            }
                        }
                    }
                    let cov_url = format!(
                        "https://api.mangadex.org/cover?manga[]={}&limit=100&order[volume]=asc",
                        url_encode(mid)
                    );
                    if let Some(craw) = curl_get_text(&cov_url, 8) {
                        if let Ok(cp) = serde_json::from_str::<Value>(&craw) {
                            if let Some(arr) = cp.get("data").and_then(|v| v.as_array()) {
                                for item in arr {
                                    let fname = item.pointer("/attributes/fileName").and_then(|v| v.as_str()).unwrap_or("");
                                    if fname.is_empty() {
                                        continue;
                                    }
                                    let url = format!("https://uploads.mangadex.org/covers/{mid}/{fname}.256.jpg");
                                    let vstr = item.pointer("/attributes/volume").and_then(|v| v.as_str()).unwrap_or("");
                                    if let Ok(vnum) = vstr.trim().parse::<u64>() {
                                        map.entry(vnum).or_insert_with(|| url.clone());
                                    }
                                    map.entry(0).or_insert(url);
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    if !map.is_empty() {
        if let Ok(mut guard) = vol_cover_cache().lock() {
            if guard.len() > 120 {
                guard.clear();
            }
            guard.insert(key, map.clone());
        }
    }
    map
}

/// Official MangaDex genre & theme tag UUIDs
pub fn genre_uuid(name: &str) -> Option<&'static str> {
    match name.to_lowercase().as_str() {
        "action" => Some("391b0423-d847-456f-aff0-8b0cfc03066b"),
        "adventure" => Some("87cc87cd-a395-47af-b27a-93258283bbc6"),
        "comedy" => Some("4d32cc48-9f00-4cca-9b5a-a839f0764984"),
        "crime" => Some("5ca48985-9a9d-4bd8-be29-80dc0303db72"),
        "drama" => Some("b9af3a63-f058-46de-a9a0-e0c13906197a"),
        "fantasy" => Some("cdc58593-87dd-415e-bbc0-2ec27bf404cc"),
        "historical" => Some("33771934-028e-4cb3-8744-691e866a923e"),
        "horror" => Some("cdad7e68-1419-41dd-bdce-27753074a640"),
        "isekai" => Some("ace04997-f6bd-436e-b261-779182193d3d"),
        "martial arts" => Some("799c202e-7daa-44eb-9cf7-8a3c0441531e"),
        "mecha" => Some("50880a9d-5440-4732-9afb-8f457127e836"),
        "mystery" => Some("ee968100-4191-4968-93d3-f82d72be7e46"),
        "psychological" => Some("3b60b75c-a2d7-4860-ab56-05f391bb889c"),
        "romance" => Some("423e2eae-a7a2-4a8b-ac03-a8351462d71d"),
        "school life" => Some("caaa44eb-cd40-4177-b930-79d3ef2afe87"),
        "sci-fi" => Some("256c8bd9-4904-4360-bf4f-508a76d67183"),
        "slice of life" => Some("e5301a23-ebd9-49dd-a0cb-2add944c7fe9"),
        "sports" => Some("69964a64-2f90-4d33-beeb-f3ed2875eb4c"),
        "supernatural" => Some("eabc5b4c-6aff-42f3-b657-3e90cbd00b75"),
        "thriller" => Some("07251805-a27e-4d59-b488-f0bfbec15168"),
        "tragedy" => Some("f8f62932-27da-4fe4-8ee1-6779a8c5edba"),
        "monsters" => Some("36fd93ea-e8b8-445e-b836-358f02b3d33d"),
        "survival" => Some("5fff9cde-849c-4d78-aab0-0d52b2ee1d25"),
        "time travel" => Some("292e862b-2d17-4062-90a2-0356caa4ae27"),
        "reincarnation" => Some("0bc90acb-ccc1-44ca-a34a-b9f3a73259d0"),
        "magic" => Some("a1f53773-c69a-4ce5-8cab-fffcd90b1565"),
        "demons" => Some("39730448-9a5f-48a2-85b0-a70db87b1233"),
        "samurai" => Some("81183756-1453-4c81-aa9e-f6e1b63be016"),
        "music" => Some("f42fbf9e-188a-447b-9fdc-f19dc1e4d685"),
        "cooking" => Some("ea2bc92d-1c26-4930-9b7c-d5c0dc1b6869"),
        _ => None,
    }
}

fn pick_localized_text(obj: Option<&Value>) -> String {
    let Some(map) = obj.and_then(|v| v.as_object()) else {
        return String::new();
    };
    for key in ["en", "ja-ro", "ko-ro", "zh-ro", "ja", "ko"] {
        if let Some(s) = map.get(key).and_then(|v| v.as_str()) {
            let t = s.trim();
            if !t.is_empty() {
                return t.to_string();
            }
        }
    }
    for v in map.values() {
        if let Some(s) = v.as_str() {
            let t = s.trim();
            if !t.is_empty() {
                return t.to_string();
            }
        }
    }
    String::new()
}

pub fn origin_label(orig_lang: &str) -> &'static str {
    match orig_lang {
        "ko" => "Manhwa",
        "zh" | "zh-hk" => "Manhua",
        _ => "Manga",
    }
}

fn looks_romanized(s: &str) -> bool {
    let low = format!(" {} ", s.to_lowercase());
    [" wa ", " no ", " ni ", " wo ", " ga ", " de ", " to ", " honjaman ", " shingeki ", " kimetsu ", " jujutsu "]
        .iter()
        .any(|p| low.contains(p))
}

fn pick_best_title(attr: &Value) -> String {
    let primary = pick_localized_text(attr.get("title"));
    if primary.is_empty() || looks_romanized(&primary) {
        if let Some(alts) = attr.get("altTitles").and_then(|v| v.as_array()) {
            for a in alts {
                if let Some(en) = a.get("en").and_then(|v| v.as_str()) {
                    let t = en.trim();
                    if !t.is_empty() && !looks_romanized(t) {
                        return t.to_string();
                    }
                }
            }
        }
    }
    primary
}

pub fn parse_manga_item(item: &Value, stats: Option<&Value>) -> Option<Value> {
    let id = item.get("id")?.as_str()?;
    let attr = item.get("attributes")?;
    let title = pick_best_title(attr);
    if title.is_empty() {
        return None;
    }
    let description = pick_localized_text(attr.get("description"));
    let orig_lang = attr
        .get("originalLanguage")
        .and_then(|v| v.as_str())
        .unwrap_or("ja");
    let status = attr
        .get("status")
        .and_then(|v| v.as_str())
        .unwrap_or("ongoing");
    let year = attr.get("year").and_then(|v| v.as_i64());
    let last_chapter = attr
        .get("lastChapter")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let demographic = attr
        .get("publicationDemographic")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();

    let mut genres: Vec<String> = Vec::new();
    if let Some(tags) = attr.get("tags").and_then(|v| v.as_array()) {
        for t in tags {
            let nm = pick_localized_text(t.pointer("/attributes/name"));
            if !nm.is_empty() && genres.len() < 10 {
                genres.push(nm);
            }
        }
    }

    let mut cover_file = String::new();
    let mut author = String::new();
    let mut artist = String::new();
    if let Some(rels) = item.get("relationships").and_then(|v| v.as_array()) {
        for r in rels {
            let rtype = r.get("type").and_then(|v| v.as_str()).unwrap_or("");
            if rtype == "cover_art" && cover_file.is_empty() {
                if let Some(fnm) = r.pointer("/attributes/fileName").and_then(|v| v.as_str()) {
                    cover_file = fnm.to_string();
                }
            } else if rtype == "author" && author.is_empty() {
                if let Some(nm) = r.pointer("/attributes/name").and_then(|v| v.as_str()) {
                    author = nm.to_string();
                }
            } else if rtype == "artist" && artist.is_empty() {
                if let Some(nm) = r.pointer("/attributes/name").and_then(|v| v.as_str()) {
                    artist = nm.to_string();
                }
            }
        }
    }

    let cover_thumb = if !cover_file.is_empty() {
        format!("https://uploads.mangadex.org/covers/{id}/{cover_file}.256.jpg")
    } else {
        String::new()
    };
    let cover_large = if !cover_file.is_empty() {
        format!("https://uploads.mangadex.org/covers/{id}/{cover_file}.512.jpg")
    } else {
        String::new()
    };

    let follows = stats
        .and_then(|s| s.get("follows"))
        .and_then(|v| v.as_u64())
        .unwrap_or(0);
    let rating = stats
        .and_then(|s| s.pointer("/rating/bayesian").or_else(|| s.pointer("/rating/average")))
        .and_then(|v| v.as_f64())
        .map(|r| (r * 100.0).round() / 100.0);

    let avail_langs: Vec<String> = attr
        .get("availableTranslatedLanguages")
        .and_then(|v| v.as_array())
        .map(|a| {
            a.iter()
                .filter_map(|x| x.as_str().map(|s| s.to_string()))
                .collect()
        })
        .unwrap_or_default();

    let mut alt_titles: Vec<String> = Vec::new();
    let mut seen_alt: HashSet<String> = HashSet::new();
    seen_alt.insert(title.to_lowercase());
    if let Some(tmap) = attr.get("title").and_then(|v| v.as_object()) {
        for v in tmap.values() {
            if let Some(s) = v.as_str().map(|x| x.trim()).filter(|x| !x.is_empty() && x.is_ascii()) {
                if seen_alt.insert(s.to_lowercase()) && alt_titles.len() < 5 {
                    alt_titles.push(s.to_string());
                }
            }
        }
    }
    if let Some(alts) = attr.get("altTitles").and_then(|v| v.as_array()) {
        for a in alts {
            for k in ["en", "ja-ro", "ko-ro", "zh-ro"] {
                if let Some(s) = a.get(k).and_then(|v| v.as_str()).map(|x| x.trim()).filter(|x| !x.is_empty() && x.is_ascii()) {
                    if seen_alt.insert(s.to_lowercase()) && alt_titles.len() < 5 {
                        alt_titles.push(s.to_string());
                    }
                }
            }
        }
    }

    Some(json!({
        "id": id,
        "title": title,
        "altTitles": alt_titles,
        "description": description,
        "type": origin_label(orig_lang),
        "originalLanguage": orig_lang,
        "status": status,
        "year": year,
        "lastChapter": last_chapter,
        "demographic": demographic,
        "genres": genres,
        "author": author,
        "artist": artist,
        "coverThumb": cover_thumb,
        "coverLarge": cover_large,
        "follows": follows,
        "rating": rating,
        "availableLanguages": avail_langs,
    }))
}

#[derive(Default)]
pub struct SearchParams {
    pub query: String,
    pub origin: String,
    pub genres: Vec<String>,
    pub match_all_genres: bool,
    pub language: String,
    pub status: String,
    pub sort: String,
    pub limit: u32,
    pub offset: u32,
}

pub fn search_manga(p: &SearchParams) -> Result<Value, String> {
    let limit = p.limit.clamp(12, 48);
    let offset = p.offset.min(9900);
    let mut qs: Vec<String> = vec![
        format!("limit={limit}"),
        format!("offset={offset}"),
        "includes[]=cover_art".to_string(),
        "includes[]=author".to_string(),
        "includes[]=artist".to_string(),
        "contentRating[]=safe".to_string(),
        "contentRating[]=suggestive".to_string(),
        "hasAvailableChapters=true".to_string(),
    ];

    let q = p.query.trim();
    if !q.is_empty() {
        qs.push(format!("title={}", url_encode(q)));
    }

    match p.origin.to_lowercase().as_str() {
        "manga" => qs.push("originalLanguage[]=ja".to_string()),
        "manhwa" => qs.push("originalLanguage[]=ko".to_string()),
        "manhua" => {
            qs.push("originalLanguage[]=zh".to_string());
            qs.push("originalLanguage[]=zh-hk".to_string());
        }
        _ => {}
    }

    let lang = p.language.trim().to_lowercase();
    if !lang.is_empty() && lang != "all" {
        qs.push(format!("availableTranslatedLanguage[]={}", url_encode(&lang)));
    }

    let status = p.status.trim().to_lowercase();
    if matches!(status.as_str(), "ongoing" | "completed" | "hiatus" | "cancelled") {
        qs.push(format!("status[]={status}"));
    }

    let mut tag_uuids: Vec<&'static str> = Vec::new();
    for g in &p.genres {
        if let Some(uid) = genre_uuid(g) {
            tag_uuids.push(uid);
        }
    }
    if !tag_uuids.is_empty() {
        for uid in tag_uuids {
            qs.push(format!("includedTags[]={uid}"));
        }
        qs.push(format!(
            "includedTagsMode={}",
            if p.match_all_genres { "AND" } else { "OR" }
        ));
    }

    match p.sort.as_str() {
        "rating" => qs.push("order[rating]=desc".to_string()),
        "latest" => qs.push("order[latestUploadedChapter]=desc".to_string()),
        "title_asc" => qs.push("order[title]=asc".to_string()),
        "title_desc" => qs.push("order[title]=desc".to_string()),
        _ => {
            if q.is_empty() {
                qs.push("order[followedCount]=desc".to_string());
            } else {
                qs.push("order[relevance]=desc".to_string());
            }
        }
    }

    let url = format!("https://api.mangadex.org/manga?{}", qs.join("&"));
    let raw = curl_get_text(&url, 15).ok_or_else(|| "Could not reach MangaDex API right now.".to_string())?;
    let parsed: Value = serde_json::from_str(&raw).map_err(|_| "Invalid response from MangaDex.".to_string())?;
    let total = parsed.get("total").and_then(|v| v.as_u64()).unwrap_or(0);
    let data = parsed
        .get("data")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();

    // Fetch real follow counts & bayesian ratings in one batch call
    let ids: Vec<String> = data
        .iter()
        .filter_map(|x| x.get("id").and_then(|v| v.as_str()).map(|s| s.to_string()))
        .collect();
    let mut stats_map: HashMap<String, Value> = HashMap::new();
    if !ids.is_empty() {
        let stat_qs = ids
            .iter()
            .map(|id| format!("manga[]={id}"))
            .collect::<Vec<_>>()
            .join("&");
        let stat_url = format!("https://api.mangadex.org/statistics/manga?{stat_qs}");
        if let Some(sraw) = curl_get_text(&stat_url, 10) {
            if let Ok(sj) = serde_json::from_str::<Value>(&sraw) {
                if let Some(obj) = sj.get("statistics").and_then(|v| v.as_object()) {
                    for (k, v) in obj {
                        stats_map.insert(k.clone(), v.clone());
                    }
                }
            }
        }
    }

    let items: Vec<Value> = data
        .iter()
        .filter_map(|item| {
            let id = item.get("id").and_then(|v| v.as_str()).unwrap_or("");
            parse_manga_item(item, stats_map.get(id))
        })
        .collect();

    Ok(json!({
        "ok": true,
        "total": total,
        "limit": limit,
        "offset": offset,
        "items": items,
    }))
}

pub fn get_manga_chapters(
    manga_id: &str,
    lang: &str,
    order: &str,
    offset: u32,
    limit: u32,
) -> Result<Value, String> {
    let mid = manga_id.trim();
    if mid.is_empty() {
        return Err("Missing manga ID".to_string());
    }
    let lim = limit.clamp(20, 100);
    let ord = if order == "desc" { "desc" } else { "asc" };
    let mut qs = vec![
        format!("limit={lim}"),
        format!("offset={offset}"),
        format!("order[chapter]={ord}"),
        format!("order[volume]={ord}"),
        "includes[]=scanlation_group".to_string(),
        "contentRating[]=safe".to_string(),
        "contentRating[]=suggestive".to_string(),
        // Strictly in-app readable chapters ONLY (never redirect to global.manga-up.com / mangaplus!)
        "includeExternalUrl=0".to_string(),
        "includeEmptyPages=0".to_string(),
    ];
    let l = lang.trim().to_lowercase();
    if !l.is_empty() && l != "all" {
        qs.push(format!("translatedLanguage[]={}", url_encode(&l)));
    }

    let url = format!("https://api.mangadex.org/manga/{}/feed?{}", url_encode(mid), qs.join("&"));
    let raw = curl_get_text(&url, 15).ok_or_else(|| "Could not fetch chapter list from MangaDex.".to_string())?;
    let parsed: Value = serde_json::from_str(&raw).map_err(|_| "Invalid chapter feed response.".to_string())?;
    let total = parsed.get("total").and_then(|v| v.as_u64()).unwrap_or(0);
    let data = parsed
        .get("data")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();

    let mut chapters: Vec<Value> = Vec::new();
    let mut seen_ch: HashSet<String> = HashSet::new();

    for ch in &data {
        let Some(cid) = ch.get("id").and_then(|v| v.as_str()) else { continue };
        let Some(attr) = ch.get("attributes") else { continue };
        let ch_num = attr.get("chapter").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
        let vol = attr.get("volume").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
        let title = attr.get("title").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
        let pages = attr.get("pages").and_then(|v| v.as_u64()).unwrap_or(0);
        let ch_lang = attr.get("translatedLanguage").and_then(|v| v.as_str()).unwrap_or("en").to_string();
        let ext_url = attr.get("externalUrl").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
        let published = attr.get("publishAt").and_then(|v| v.as_str()).unwrap_or("").to_string();

        // Strictly reject any chapter without in-app pages or pointing to an external website
        if pages == 0 || !ext_url.is_empty() {
            continue;
        }

        let mut group = String::new();
        if let Some(rels) = ch.get("relationships").and_then(|v| v.as_array()) {
            for r in rels {
                if r.get("type").and_then(|v| v.as_str()) == Some("scanlation_group") {
                    if let Some(nm) = r.pointer("/attributes/name").and_then(|v| v.as_str()) {
                        group = nm.to_string();
                        break;
                    }
                }
            }
        }

        let dedup_key = format!("{ch_lang}:{ch_num}");
        let is_dup = !ch_num.is_empty() && !seen_ch.insert(dedup_key);

        chapters.push(json!({
            "id": cid,
            "chapter": ch_num,
            "volume": vol,
            "title": title,
            "pages": pages,
            "language": ch_lang,
            "group": if group.is_empty() { "Community" } else { &group },
            "published": published,
            "isDuplicate": is_dup,
        }));
    }

    Ok(json!({
        "ok": true,
        "total": total,
        "offset": offset,
        "limit": lim,
        "chapters": chapters,
    }))
}

pub fn get_chapter_pages(chapter_id: &str, data_saver: bool) -> Result<Value, String> {
    let cid = chapter_id.trim();
    if cid.is_empty() {
        return Err("Missing chapter ID".to_string());
    }
    let url = format!("https://api.mangadex.org/at-home/server/{}", url_encode(cid));
    let raw = curl_get_text(&url, 15).ok_or_else(|| "Could not reach MangaDex image server.".to_string())?;
    let parsed: Value = serde_json::from_str(&raw).map_err(|_| "Invalid chapter pages response.".to_string())?;
    let base_url = parsed
        .get("baseUrl")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim_end_matches('/');
    let hash = parsed
        .pointer("/chapter/hash")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let mode_key = if data_saver { "dataSaver" } else { "data" };
    let path_seg = if data_saver { "data-saver" } else { "data" };
    let files = parsed
        .pointer(&format!("/chapter/{mode_key}"))
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();

    if base_url.is_empty() || hash.is_empty() || files.is_empty() {
        return Err("No readable pages returned for this chapter (may be hosted externally).".to_string());
    }

    let pages: Vec<String> = files
        .iter()
        .filter_map(|f| f.as_str())
        .map(|fname| format!("{base_url}/{path_seg}/{hash}/{fname}"))
        .collect();

    Ok(json!({
        "ok": true,
        "chapterId": cid,
        "count": pages.len(),
        "dataSaver": data_saver,
        "pages": pages,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_genres_and_parses_manga_payload() {
        assert!(genre_uuid("Action").is_some());
        assert!(genre_uuid("Isekai").is_some());
        assert!(genre_uuid("Psychological").is_some());
        assert_eq!(origin_label("ja"), "Manga");
        assert_eq!(origin_label("ko"), "Manhwa");
        assert_eq!(origin_label("zh"), "Manhua");

        let sample = json!({
            "id": "abc-123",
            "attributes": {
                "title": { "en": "Berserk" },
                "description": { "en": "Dark fantasy epic." },
                "originalLanguage": "ja",
                "status": "ongoing",
                "year": 1989,
                "lastChapter": "376",
                "availableTranslatedLanguages": ["en", "fr"],
                "tags": [{ "attributes": { "name": { "en": "Action" } } }]
            },
            "relationships": [
                { "type": "cover_art", "attributes": { "fileName": "cover.jpg" } },
                { "type": "author", "attributes": { "name": "Kentaro Miura" } }
            ]
        });
        let stats = json!({ "follows": 794592, "rating": { "bayesian": 9.47 } });
        let parsed = parse_manga_item(&sample, Some(&stats)).unwrap();
        assert_eq!(parsed["title"], "Berserk");
        assert_eq!(parsed["type"], "Manga");
        assert_eq!(parsed["follows"], 794592);
        assert_eq!(parsed["author"], "Kentaro Miura");
        assert!(parsed["coverThumb"].as_str().unwrap().contains("abc-123/cover.jpg.256.jpg"));
    }
}
