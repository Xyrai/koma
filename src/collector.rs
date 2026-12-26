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

fn url_encode(s: &str) -> String {
    crate::mangadex::url_encode(s)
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
        "User-Agent: Koma/1.0 (Desktop Manga Collector)",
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

fn curl_post_json(url: &str, body: &str, timeout_secs: u32) -> Option<String> {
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
        "-X",
        "POST",
        "-H",
        "Content-Type: application/json",
        "-H",
        "Accept: application/json",
        "-H",
        "User-Agent: Koma/1.0 (Desktop Manga Collector)",
        "--data-raw",
        body,
        url,
    ]);
    no_window(&mut cmd);
    let out = cmd.output().ok()?;
    if !out.status.success() {
        return None;
    }
    String::from_utf8(out.stdout).ok()
}

fn curl_post_form(url: &str, body: &str, timeout_secs: u32) -> Option<String> {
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
        "-X",
        "POST",
        "-H",
        "Content-Type: application/x-www-form-urlencoded",
        "-H",
        "User-Agent: Koma/1.0 (Desktop Manga Collector)",
        "--data-raw",
        body,
        url,
    ]);
    no_window(&mut cmd);
    let out = cmd.output().ok()?;
    if !out.status.success() {
        return None;
    }
    String::from_utf8(out.stdout).ok()
}

fn haversine_km(lat1: f64, lon1: f64, lat2: f64, lon2: f64) -> f64 {
    let r = 6371.0_f64;
    let dlat = (lat2 - lat1).to_radians();
    let dlon = (lon2 - lon1).to_radians();
    let a = (dlat / 2.0).sin().powi(2)
        + lat1.to_radians().cos() * lat2.to_radians().cos() * (dlon / 2.0).sin().powi(2);
    let c = 2.0 * a.sqrt().atan2((1.0 - a).sqrt());
    (r * c * 10.0).round() / 10.0
}

/// Verified flagship physical manga, comic, and English book stores in the Netherlands & Belgium
fn verified_flagship_manga_shops() -> Vec<(&'static str, &'static str, f64, f64, &'static str, &'static str)> {
    vec![
        ("Henk Comics & Manga", "Zeedijk 136, Amsterdam", 52.3755, 4.9001, "Manga & Comics Specialist", "https://www.comics.nl/"),
        ("Waterstones Amsterdam (Manga Floor)", "Kalverstraat 152, Amsterdam", 52.3688, 4.8906, "Huge English Manga Section", "https://www.waterstones.com/"),
        ("American Book Center (ABC)", "Spui 12, Amsterdam", 52.3689, 4.8891, "English Manga & Collector Editions", "https://abc.nl/"),
        ("Lambiek Comic Shop", "Koningsstraat 27, Amsterdam", 52.3712, 4.9007, "Historic Comic & Manga Shop", "https://www.lambiek.net/"),
        ("Athenaeum Boekhandel", "Spui 14-16, Amsterdam", 52.3687, 4.8888, "Bookstore & Graphic Novels", "https://www.athenaeum.nl/"),
        ("Stripwinkel Beeldverhaal", "Kleine Houtstraat 68, Haarlem", 52.3788, 4.6378, "Comics & Manga Shop", "https://www.beeldverhaal.nl/"),
        ("Boekhandel De Vries Van Stockum", "Gedempte Oude Gracht 27, Haarlem", 52.3802, 4.6327, "Bookstore & Manga", "https://www.devriesvanstockum.nl/"),
        ("American Book Center Den Haag", "Lange Poten 23, Den Haag", 52.0785, 4.3156, "English Manga & Light Novels", "https://abc.nl/"),
        ("Stripwinkel Silvester", "Lange Poten 29, Den Haag", 52.0786, 4.3160, "Comics & Manga Specialist", "https://www.silvesterstrips.nl/"),
        ("Donner Rotterdam", "Coolsingel 129, Rotterdam", 51.9209, 4.4789, "Flagship Bookstore & Manga Floor", "https://www.donner.nl/"),
        ("Yendor Comics & Manga", "Korte Hoogstraat 16A, Rotterdam", 51.9202, 4.4828, "Manga, Comics & Collectibles", "https://www.yendor.nl/"),
        ("Stripwinkel Blunder", "Oudegracht 203, Utrecht", 52.0882, 5.1204, "Comics & Manga Shop", "https://www.blunder.nl/"),
        ("Broese Boekverkopers", "Oudegracht 112B, Utrecht", 52.0913, 5.1185, "Bookstore & English Manga", "https://www.broese.nl/"),
        ("Eppo Stripwinkel", "Kleine Berg 33, Eindhoven", 51.4368, 5.4754, "Manga & Comics Specialist", "https://www.eppo.nl/"),
        ("Stripwinkel Akim", "Ulgersmaweg 10, Groningen", 53.2266, 6.5844, "Comics & Manga Specialist", "https://www.akim.nl/"),
        ("Stripwinkel Sjors", "Voorstraat 228, Dordrecht", 51.8134, 4.6669, "Comics & Manga Specialist", "https://www.stripwinkelsjors.nl/"),
        ("De Noorman Strips", "Koningstraat 12, Arnhem", 51.9810, 5.9102, "Comics & Manga Shop", "https://www.denoorman.nl/"),
        ("Mekanik Strip", "Sint-Jacobsmarkt 73, Antwerpen", 51.2197, 4.4109, "Huge BE/NL Manga & Comics", "https://www.mekanik-strip.be/"),
    ]
}

/// Automatically discovers nearby physical manga, comic, anime, and book stores around ANY city worldwide.
pub fn find_nearby_manga_stores(query: &str, radius_km: Option<f64>) -> Result<Value, String> {
    let q = query.trim();
    if q.is_empty() {
        return Err("Enter a city name (e.g. Amsterdam, Haarlem, Rotterdam, Tokyo, London).".to_string());
    }
    let rad = radius_km.unwrap_or(10.0).clamp(1.0, 50.0);

    let geo_url = format!(
        "https://nominatim.openstreetmap.org/search?q={}&format=json&limit=1&addressdetails=1",
        url_encode(q)
    );
    let raw_geo = curl_get(&geo_url, 10).ok_or_else(|| "Could not reach geocoder right now.".to_string())?;
    let geo_arr: Value = serde_json::from_str(&raw_geo).map_err(|_| "Invalid geocoder response.".to_string())?;
    let first = geo_arr
        .as_array()
        .and_then(|a| a.first())
        .ok_or_else(|| format!("Could not locate '{q}'."))?;

    let lat: f64 = first.get("lat").and_then(|v| v.as_str()).and_then(|s| s.parse().ok()).unwrap_or(52.3676);
    let lon: f64 = first.get("lon").and_then(|v| v.as_str()).and_then(|s| s.parse().ok()).unwrap_or(4.9041);
    let display = first.get("display_name").and_then(|v| v.as_str()).unwrap_or(q).to_string();

    let mut stores: Vec<Value> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();

    // 1. Add verified flagship manga/comic shops within radius
    for (name, addr, slat, slon, cat, site) in verified_flagship_manga_shops() {
        let d = haversine_km(lat, lon, slat, slon);
        if d <= rad {
            let key = name.to_lowercase();
            if seen.insert(key) {
                stores.push(json!({
                    "name": name,
                    "category": cat,
                    "address": addr,
                    "lat": slat,
                    "lon": slon,
                    "distance_km": d,
                    "website": site,
                    "mapsUrl": format!("https://www.google.com/maps/search/?api=1&query={}", url_encode(&format!("{name} {addr}"))),
                    "specialist": true,
                }));
            }
        }
    }

    // 2. Fast Overpass bbox query for ALL physical book, comic, anime & collectible stores worldwide
    let dlat = rad / 111.0;
    let dlon = rad / (111.0 * lat.to_radians().cos().abs().max(0.2));
    let s = lat - dlat;
    let n = lat + dlat;
    let w = lon - dlon;
    let e = lon + dlon;
    let ql = format!(
        "[out:json][timeout:10];nwr[\"shop\"~\"^(books|comics|anime|collectibles|games|hobby)$\"]({s:.4},{w:.4},{n:.4},{e:.4});out center 120;"
    );
    let form_body = format!("data={}", url_encode(&ql));
    let mirrors = [
        "https://overpass-api.de/api/interpreter",
        "https://overpass.kumi.systems/api/interpreter",
        "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
    ];
    for ep in mirrors {
        if let Some(raw) = curl_post_form(ep, &form_body, 10) {
            if let Ok(ov) = serde_json::from_str::<Value>(&raw) {
                if let Some(els) = ov.get("elements").and_then(|v| v.as_array()) {
                    for el in els {
                        let Some(tags) = el.get("tags") else { continue };
                        let Some(name) = tags.get("name").and_then(|v| v.as_str()).map(|x| x.trim()).filter(|x| !x.is_empty()) else { continue };
                        let elat = el.get("lat").or_else(|| el.pointer("/center/lat")).and_then(|v| v.as_f64());
                        let elon = el.get("lon").or_else(|| el.pointer("/center/lon")).and_then(|v| v.as_f64());
                        let (Some(slat), Some(slon)) = (elat, elon) else { continue };
                        let dist = haversine_km(lat, lon, slat, slon);
                        if dist > rad { continue; }
                        let key = name.to_lowercase();
                        if !seen.insert(key) { continue; }
                        let shop_t = tags.get("shop").and_then(|v| v.as_str()).unwrap_or("books");
                        let specialist = matches!(shop_t, "comics" | "anime") || name.to_lowercase().contains("manga") || name.to_lowercase().contains("comic") || name.to_lowercase().contains("strip");
                        let cat = if specialist {
                            "Manga & Comics Store"
                        } else if shop_t == "books" {
                            "Bookstore (Check Manga Section)"
                        } else {
                            "Hobby & Collectibles"
                        };
                        let street = tags.get("addr:street").and_then(|v| v.as_str()).unwrap_or("");
                        let hno = tags.get("addr:housenumber").and_then(|v| v.as_str()).unwrap_or("");
                        let city_t = tags.get("addr:city").and_then(|v| v.as_str()).unwrap_or(q);
                        let addr = if !street.is_empty() {
                            format!("{} {}, {}", street, hno, city_t).replace(" ,", ",")
                        } else {
                            city_t.to_string()
                        };
                        let site = tags
                            .get("website")
                            .or_else(|| tags.get("contact:website"))
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .to_string();

                        stores.push(json!({
                            "name": name,
                            "category": cat,
                            "address": addr,
                            "lat": slat,
                            "lon": slon,
                            "distance_km": dist,
                            "website": site,
                            "mapsUrl": format!("https://www.google.com/maps/search/?api=1&query={}", url_encode(&format!("{name} {addr}"))),
                            "specialist": specialist,
                        }));
                    }
                    break;
                }
            }
        }
    }

    stores.sort_by(|a, b| {
        let aspec = a.get("specialist").and_then(|v| v.as_bool()).unwrap_or(false);
        let bspec = b.get("specialist").and_then(|v| v.as_bool()).unwrap_or(false);
        let ad = a.get("distance_km").and_then(|v| v.as_f64()).unwrap_or(999.0) - if aspec { 1.5 } else { 0.0 };
        let bd = b.get("distance_km").and_then(|v| v.as_f64()).unwrap_or(999.0) - if bspec { 1.5 } else { 0.0 };
        ad.partial_cmp(&bd).unwrap_or(std::cmp::Ordering::Equal)
    });
    stores.truncate(80);

    Ok(json!({
        "ok": true,
        "city": q,
        "location": display,
        "radius_km": rad,
        "count": stores.len(),
        "stores": stores,
    }))
}

/// Builds a cheapest-to-most-expensive collector store offer matrix for any manga/manhwa/manhua
/// across single volume, box set / full collection, deluxe hardcover, and limited / JP editions.
pub fn isbn13_to_isbn10(isbn13: &str) -> Option<String> {
    let digits: String = isbn13.chars().filter(|c| c.is_ascii_digit()).collect();
    if digits.len() != 13 || !digits.starts_with("978") {
        return None;
    }
    let body = &digits[3..12];
    let mut sum: u32 = 0;
    for (i, ch) in body.chars().enumerate() {
        let d = ch.to_digit(10)?;
        sum += d * (10 - i as u32);
    }
    let rem = (11 - (sum % 11)) % 11;
    let check = if rem == 10 {
        'X'
    } else {
        char::from_digit(rem, 10)?
    };
    Some(format!("{body}{check}"))
}

pub fn slugify_single(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut prev_dash = true;
    for ch in s.chars() {
        let lower = ch.to_ascii_lowercase();
        if lower.is_ascii_alphanumeric() {
            out.push(lower);
            prev_dash = false;
        } else if matches!(ch, ' ' | '-' | '_' | '.' | ',' | ':' | '/' | '&' | '+' | '(' | ')') {
            if !prev_dash {
                out.push('-');
                prev_dash = true;
            }
        }
    }
    while out.ends_with('-') {
        out.pop();
    }
    if out.is_empty() {
        "book".to_string()
    } else {
        out
    }
}

pub fn slugify_libris(s: &str) -> String {
    let parts: Vec<String> = s
        .split(|c| c == ',' || c == ':')
        .map(|p| slugify_single(p.trim()))
        .filter(|p| !p.is_empty() && p != "book")
        .collect();
    if parts.is_empty() {
        slugify_single(s)
    } else {
        parts.join("--")
    }
}

fn curl_get_html(url: &str, timeout_secs: u32) -> Option<String> {
    let mut cmd = Command::new("curl");
    cmd.args([
        "-g",
        "-f",
        "-sS",
        "-L",
        "--ssl-no-revoke",
        "--max-time",
        &timeout_secs.to_string(),
        "--connect-timeout",
        "3",
        "-H",
        "User-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
        "-H",
        "Accept: text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "-H",
        "Accept-Language: nl-NL,nl;q=0.9,en;q=0.8",
        url,
    ]);
    no_window(&mut cmd);
    let out = cmd.output().ok()?;
    if !out.status.success() {
        return None;
    }
    String::from_utf8(out.stdout).ok()
}

fn is_english_isbn(isbn13: &str) -> bool {
    isbn13.starts_with("9781") || isbn13.starts_with("9780") || isbn13.starts_with("9798")
}

fn convert_gbp_if_needed(html: &str, price: f64) -> f64 {
    if html.contains("\"priceCurrency\":\"GBP\"")
        || html.contains("\"priceCurrency\": \"GBP\"")
        || html.contains("currency=\"GBP\"")
    {
        ((price * 1.18) * 100.0).round() / 100.0
    } else {
        price
    }
}

fn parse_price_number(raw: &str) -> Option<f64> {
    let trimmed = raw.trim().trim_matches(|c: char| !c.is_ascii_digit() && c != ',' && c != '.');
    if trimmed.is_empty() {
        return None;
    }
    let normalized = if trimmed.contains(',') && trimmed.contains('.') {
        if trimmed.rfind(',') > trimmed.rfind('.') {
            trimmed.replace('.', "").replace(',', ".")
        } else {
            trimmed.replace(',', "")
        }
    } else if trimmed.contains(',') {
        trimmed.replace(',', ".")
    } else {
        trimmed.to_string()
    };
    let val = normalized.parse::<f64>().ok()?;
    if (2.5..=650.0).contains(&val) {
        Some((val * 100.0).round() / 100.0)
    } else {
        None
    }
}

fn extract_eur_price_from_html(html: &str) -> Option<f64> {
    let patterns = [
        "\"price\":\"",
        "\"price\": \"",
        "\"price\":",
        "\"lowPrice\":\"",
        "\"lowPrice\":",
        "itemprop=\"price\" content=\"",
        "property=\"product:price:amount\" content=\"",
        "property=\"og:price:amount\" content=\"",
        "data-price=\"",
    ];
    for pat in patterns {
        let mut search_from = 0usize;
        while let Some(rel) = html[search_from..].find(pat) {
            let start = search_from + rel + pat.len();
            let slice = &html[start..(start + 24).min(html.len())];
            let token: String = slice
                .chars()
                .skip_while(|c| c.is_whitespace() || *c == '"' || *c == '\'')
                .take_while(|c| c.is_ascii_digit() || *c == '.' || *c == ',')
                .collect();
            if let Some(p) = parse_price_number(&token) {
                return Some(p);
            }
            search_from = start;
        }
    }
    // Fallback: look for Euro sign followed by price (e.g. "€ 13,99" or "&euro; 13,99")
    for marker in ["\u{20ac}", "&euro;"] {
        let mut search_from = 0usize;
        while let Some(rel) = html[search_from..].find(marker) {
            let start = search_from + rel + marker.len();
            let slice = &html[start..(start + 20).min(html.len())];
            let token: String = slice
                .chars()
                .skip_while(|c| c.is_whitespace() || *c == ';' || *c == ':')
                .take_while(|c| c.is_ascii_digit() || *c == '.' || *c == ',')
                .collect();
            if token.contains(',') || token.contains('.') {
                if let Some(p) = parse_price_number(&token) {
                    return Some(p);
                }
            }
            search_from = start;
        }
    }
    None
}

fn extract_og_image_from_html(html: &str) -> Option<String> {
    let markers = [
        "property=\"og:image\" content=\"",
        "property='og:image' content='",
        "content=\"",
    ];
    for marker in &markers[..2] {
        if let Some(pos) = html.find(marker) {
            let start = pos + marker.len();
            let end_ch = if marker.ends_with('\'') { '\'' } else { '"' };
            if let Some(rel_end) = html[start..].find(end_ch) {
                let url = html[start..start + rel_end].trim();
                if url.starts_with("https://") && !url.to_lowercase().contains("logo") {
                    return Some(url.to_string());
                }
            }
        }
    }
    // Check reversed attribute order: content="https://..." property="og:image"
    if let Some(pos) = html.find("property=\"og:image\"") {
        let back_start = pos.saturating_sub(260);
        let window = &html[back_start..pos];
        if let Some(cpos) = window.rfind(markers[2]) {
            let s = back_start + cpos + markers[2].len();
            if let Some(rel_end) = html[s..].find('"') {
                let url = html[s..s + rel_end].trim();
                if url.starts_with("https://") && !url.to_lowercase().contains("logo") {
                    return Some(url.to_string());
                }
            }
        }
    }
    None
}

fn extract_volume_number(title: &str) -> Option<u32> {
    let lower = title.to_lowercase();
    for key in ["vol. ", "vol.", "vol ", "volume ", "book ", "tpb ", " #", "#"] {
        if let Some(pos) = lower.find(key) {
            let rest = &lower[pos + key.len()..];
            let digits: String = rest
                .chars()
                .skip_while(|c| c.is_whitespace())
                .take_while(|c| c.is_ascii_digit())
                .collect();
            if let Ok(n) = digits.parse::<u32>() {
                if n > 0 && n < 500 {
                    return Some(n);
                }
            }
        }
    }
    None
}

fn pick_best_isbn13(isbns: &[Value]) -> Option<String> {
    let mut best_en: Option<String> = None;
    let mut best_any: Option<String> = None;
    for v in isbns {
        let Some(raw) = v.as_str() else { continue };
        let clean: String = raw.chars().filter(|c| c.is_ascii_digit()).collect();
        if clean.len() == 13 && (clean.starts_with("978") || clean.starts_with("979")) {
            if clean.starts_with("9781") || clean.starts_with("9780") {
                if best_en.is_none() {
                    best_en = Some(clean.clone());
                }
            }
            if best_any.is_none() {
                best_any = Some(clean);
            }
        }
    }
    best_en.or(best_any)
}

/// Resolves real physical manga/manhwa editions, ISBN-13/ISBN-10 identifiers, publishers, and book cover images
/// via Open Library (free, zero API keys).
pub fn resolve_physical_editions(title: &str, edition: &str, author_hint: &str) -> Result<Value, String> {
    let clean = title.trim();
    if clean.is_empty() {
        return Err("Provide a manga title to resolve physical editions.".to_string());
    }
    let query_str = match edition {
        "boxset" => format!("{clean} box set"),
        "deluxe" => format!("{clean} deluxe"),
        "limited" => format!("{clean} collector edition"),
        _ => clean.to_string(),
    };

    let fetch_ol = |q: &str| -> Vec<Value> {
        let url = format!(
            "https://openlibrary.org/search.json?q={}&fields=title,author_name,isbn,cover_i,publisher,first_publish_year&limit=24",
            url_encode(q)
        );
        let Some(raw) = curl_get(&url, 10) else {
            return Vec::new();
        };
        let Ok(parsed) = serde_json::from_str::<Value>(&raw) else {
            return Vec::new();
        };
        parsed
            .get("docs")
            .and_then(|v| v.as_array())
            .cloned()
            .unwrap_or_default()
    };

    let (docs, md_covers) = std::thread::scope(|s| {
        let h_ol = s.spawn(|| fetch_ol(&query_str));
        let h_md = s.spawn(|| crate::mangadex::fetch_volume_covers_by_title(clean));
        (h_ol.join().unwrap_or_default(), h_md.join().unwrap_or_default())
    });

    let mut seen_isbn: HashSet<String> = HashSet::new();
    let mut editions: Vec<Value> = Vec::new();

    for doc in &docs {
        let doc_title = doc.get("title").and_then(|v| v.as_str()).unwrap_or("").trim();
        if doc_title.is_empty() {
            continue;
        }
        let isbns = doc.get("isbn").and_then(|v| v.as_array()).map(|a| a.as_slice()).unwrap_or(&[]);
        let Some(isbn13) = pick_best_isbn13(isbns) else {
            continue;
        };
        if !seen_isbn.insert(isbn13.clone()) {
            continue;
        }
        let isbn10 = isbn13_to_isbn10(&isbn13).unwrap_or_default();
        let author = doc
            .pointer("/author_name/0")
            .and_then(|v| v.as_str())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| author_hint.trim().to_string());
        let publisher = doc
            .pointer("/publisher/0")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let year = doc.get("first_publish_year").and_then(|v| v.as_i64());
        let cover_i = doc.get("cover_i").and_then(|v| v.as_u64());
        let lower_t = doc_title.to_lowercase();
        let ed_tag = if lower_t.contains("box set") || lower_t.contains("boxset") || lower_t.contains("complete collection") || lower_t.contains("complete box") || lower_t.contains("bundle") {
            "boxset"
        } else if lower_t.contains("deluxe") || lower_t.contains("omnibus") || lower_t.contains("hardcover") || lower_t.contains("colossal") || lower_t.contains("3-in-1") || lower_t.contains("2-in-1") || lower_t.contains("big") || lower_t.contains("definitive") || lower_t.contains("perfect edition") || lower_t.contains("kanzenban") {
            "deluxe"
        } else if lower_t.contains("limited") || lower_t.contains("collector") || lower_t.contains("special edition") || lower_t.contains("artbook") || lower_t.contains("variant") {
            "limited"
        } else {
            "single"
        };
        if edition != "single" && ed_tag != edition {
            continue;
        }
        let vol_num = extract_volume_number(doc_title);
        let cover_url = if ed_tag == "single" {
            vol_num
                .and_then(|v| md_covers.get(&(v as u64)).cloned())
                .or_else(|| cover_i.map(|cid| format!("https://covers.openlibrary.org/b/id/{cid}-M.jpg?default=false")))
                .or_else(|| md_covers.get(&0).cloned())
                .unwrap_or_default()
        } else {
            cover_i
                .map(|cid| format!("https://covers.openlibrary.org/b/id/{cid}-M.jpg?default=false"))
                .or_else(|| vol_num.and_then(|v| md_covers.get(&(v as u64)).cloned()))
                .or_else(|| md_covers.get(&0).cloned())
                .unwrap_or_default()
        };

        editions.push(json!({
            "title": doc_title,
            "author": author,
            "isbn13": isbn13,
            "isbn10": isbn10,
            "englishIsbn": is_english_isbn(&isbn13),
            "publisher": publisher,
            "year": year,
            "coverUrl": cover_url,
            "editionTag": ed_tag,
            "volume": vol_num,
        }));
    }

    // Drop foreign-language prints (e.g. Spanish 97884, French 9782) whenever English ISBN prints exist
    let has_english = editions
        .iter()
        .any(|e| e.get("englishIsbn").and_then(|v| v.as_bool()).unwrap_or(false));
    if has_english {
        editions.retain(|e| e.get("englishIsbn").and_then(|v| v.as_bool()).unwrap_or(false));
    }

    // Prioritize English ISBN, matching edition tag, then sort by volume number ascending
    editions.sort_by(|a, b| {
        let a_en = a.get("englishIsbn").and_then(|v| v.as_bool()).unwrap_or(false);
        let b_en = b.get("englishIsbn").and_then(|v| v.as_bool()).unwrap_or(false);
        let a_match = a.get("editionTag").and_then(|v| v.as_str()) == Some(edition);
        let b_match = b.get("editionTag").and_then(|v| v.as_str()) == Some(edition);
        let a_vol = a.get("volume").and_then(|v| v.as_u64()).unwrap_or(999);
        let b_vol = b.get("volume").and_then(|v| v.as_u64()).unwrap_or(999);
        b_en.cmp(&a_en)
            .then_with(|| b_match.cmp(&a_match))
            .then_with(|| a_vol.cmp(&b_vol))
    });
    editions.truncate(16);

    Ok(json!({
        "ok": true,
        "title": clean,
        "edition": edition,
        "count": editions.len(),
        "editions": editions,
    }))
}

fn compute_shipping_nl(store_id: &str, book_eur: f64, edition: &str) -> (f64, bool, &'static str) {
    let is_heavy = edition == "boxset";
    match store_id {
        "blackwells" => (0.0, false, "Free EU shipping included"),
        "amazon_nl" => {
            if book_eur >= 20.0 {
                (0.0, false, "Free NL shipping (>= €20)")
            } else {
                (2.99, false, "NL delivery (free >= €20 or Prime)")
            }
        }
        "bol" => {
            if book_eur >= 20.0 {
                (0.0, false, "Free NL/BE shipping (>= €20)")
            } else {
                (2.99, false, "NL/BE delivery (free >= €20 or Select)")
            }
        }
        "libris" => {
            if book_eur >= 20.0 {
                (0.0, true, "Free PostNL (>= €20) or local bookshop pickup")
            } else {
                (2.95, true, "PostNL (free >= €20 or local bookshop pickup)")
            }
        }
        "bruna" => {
            if book_eur >= 20.0 {
                (0.0, true, "Free PostNL (>= €20) or 250+ NL Bruna pickup")
            } else {
                (2.99, true, "PostNL (free >= €20 or free NL shop pickup)")
            }
        }
        "athenaeum" => {
            if book_eur >= 25.0 {
                (0.0, true, "Free PostNL (>= €25) or Spui/Haarlem pickup")
            } else {
                (3.95, true, "PostNL (free >= €25 or Spui/Haarlem pickup)")
            }
        }
        "stumpel" => {
            if book_eur >= 25.0 {
                (0.0, true, "Free PostNL (>= €25) or NL store pickup")
            } else {
                (3.95, true, "PostNL (free >= €25 or free NL store pickup)")
            }
        }
        "standaard" => {
            if book_eur >= 25.0 {
                (0.0, false, "Free NL/BE shipping (>= €25)")
            } else {
                (3.95, false, "NL/BE delivery (free >= €25)")
            }
        }
        "boekenwereld" => {
            if book_eur >= 25.0 {
                (0.0, false, "Free PostNL (>= €25)")
            } else {
                (3.95, false, "PostNL NL/BE (free >= €25)")
            }
        }
        "abc" => {
            if book_eur >= 35.0 {
                (0.0, true, "Free NL post (>= €35) or Amsterdam/Den Haag pickup")
            } else {
                (4.95, true, "NL post (free >= €35 or Spui/Den Haag pickup)")
            }
        }
        "scifier" => (
            if is_heavy { 9.95 } else { 5.95 },
            false,
            if is_heavy {
                "Heavy UK -> EU box set parcel (customs pre-paid)"
            } else {
                "Tracked UK -> EU parcel (customs pre-paid)"
            },
        ),
        "archonia" => {
            if book_eur >= 125.0 {
                (0.0, false, "Free BE -> NL collector box (>= €125)")
            } else {
                (6.95, false, "Armored BE -> NL collector box (free >= €125)")
            }
        }
        "henk" => {
            if book_eur >= 75.0 {
                (0.0, true, "Free NL post (>= €75) or Zeedijk 136 walk-in")
            } else {
                (5.95, true, "PostNL (free >= €75 or free Zeedijk pickup)")
            }
        }
        "waterstones" => (
            if is_heavy { 14.95 } else { 8.95 },
            true,
            if is_heavy {
                "Heavy UK -> EU box courier (or €0 walk-in Kalverstraat AMS)"
            } else {
                "UK -> EU courier (or €0 walk-in Kalverstraat AMS)"
            },
        ),
        "vinted" => (
            if is_heavy { 5.99 } else { 3.79 },
            false,
            "EU parcel + Buyer Protection fee",
        ),
        "marktplaats" => (
            if is_heavy { 6.95 } else { 4.25 },
            true,
            "PostNL parcel (or €0 local NL pickup)",
        ),
        "buyee" => (
            if is_heavy { 34.0 } else { 18.50 },
            false,
            "JP international airmail + proxy fee",
        ),
        _ => (3.95, false, "Standard EU delivery"),
    }
}

fn build_store_matrix(
    title: &str,
    author: &str,
    isbn13: &str,
    edition: &str,
    volume: u32,
    origin: &str,
    cover_url: &str,
    scrape_live: bool,
) -> Value {
    let clean = title.trim();
    let is_manhwa = origin.eq_ignore_ascii_case("manhwa");
    let vol_num = volume.max(1);
    let isbn_clean: String = isbn13.chars().filter(|c| c.is_ascii_digit()).collect();
    let has_isbn = isbn_clean.len() == 13 && (isbn_clean.starts_with("978") || isbn_clean.starts_with("979"));
    let isbn10 = if has_isbn {
        isbn13_to_isbn10(&isbn_clean).unwrap_or_default()
    } else {
        String::new()
    };

    let (q_suffix, ed_label, base_eur): (&str, &str, f64) = match edition {
        "boxset" => ("box set complete collection", "Full Collection / Box Set", if is_manhwa { 145.0 } else { 138.0 }),
        "deluxe" => ("deluxe edition hardcover omnibus", "Deluxe / Omnibus Hardcover", if is_manhwa { 26.0 } else { 42.0 }),
        "limited" => ("limited collector special edition", "Limited / Collector's Edition", 34.0),
        _ => ("", "Single Volume Paperback", if is_manhwa { 15.99 } else { 11.99 }),
    };

    let display_title = if has_isbn || edition != "single" || clean.to_lowercase().contains("vol") {
        clean.to_string()
    } else {
        format!("{clean}, Vol. {vol_num}")
    };

    let full_q = if has_isbn {
        isbn_clean.clone()
    } else if edition == "single" {
        format!("{clean} vol {vol_num} manga")
    } else {
        format!("{clean} {q_suffix}")
    };
    let enc_q = url_encode(&full_q);
    let enc_title = url_encode(clean);
    let enc_isbn_or_q = if has_isbn { url_encode(&isbn_clean) } else { enc_q.clone() };
    let enc_isbn_or_title = if has_isbn { url_encode(&isbn_clean) } else { enc_title.clone() };

    let slug_s = slugify_single(&display_title);
    let slug_l = slugify_libris(&display_title);
    let author_clean = if author.trim().is_empty() { "manga" } else { author.trim() };
    let author_slug = slugify_single(author_clean);

    // Direct ISBN product page URLs across Dutch & EU bookstores
    let standaard_url = if has_isbn {
        format!("https://www.standaardboekhandel.be/p/{slug_s}-{isbn_clean}")
    } else {
        format!("https://www.standaardboekhandel.be/zoeken?q={enc_q}")
    };
    let stumpel_url = if has_isbn {
        format!("https://www.stumpel.nl/{slug_s}-{isbn_clean}")
    } else {
        format!("https://www.stumpel.nl/catalogsearch/result/?q={enc_q}")
    };
    let libris_url = if has_isbn {
        format!("https://libris.nl/sonneveld/a/{author_slug}/{slug_l}/{isbn_clean}")
    } else {
        format!("https://libris.nl/zoeken?t={enc_q}")
    };
    let athenaeum_url = if has_isbn {
        format!("https://athenaeumscheltema.nl/a/{author_slug}/{slug_l}/{isbn_clean}")
    } else {
        format!("https://athenaeumscheltema.nl/zoeken?t={enc_q}")
    };
    let bruna_url = if has_isbn {
        format!("https://www.bruna.nl/engelse-boeken/{slug_s}-{isbn_clean}")
    } else {
        format!("https://www.bruna.nl/zoeken?search={enc_q}")
    };
    let boekenwereld_direct = if has_isbn {
        format!("https://www.boekenwereld.com/{slug_s}-{isbn_clean}")
    } else {
        format!("https://www.boekenwereld.com/catalogsearch/result/?q={enc_q}")
    };
    let boekenwereld_fallback = format!("https://www.boekenwereld.com/catalogsearch/result/?q={enc_isbn_or_q}");
    let scifier_direct = if has_isbn && !author.trim().is_empty() {
        format!("https://scifier.com/{slug_s}-{author_slug}-{isbn_clean}/")
    } else {
        format!("https://scifier.com/search.php?search_query={enc_isbn_or_q}")
    };
    let scifier_fallback = format!("https://scifier.com/search.php?search_query={enc_isbn_or_q}");
    let amazon_url = if !isbn10.is_empty() {
        format!("https://www.amazon.nl/dp/{isbn10}")
    } else {
        format!("https://www.amazon.nl/s?k={enc_q}")
    };
    let blackwells_url = if has_isbn {
        format!("https://blackwells.co.uk/bookshop/product/{isbn_clean}")
    } else {
        format!("https://blackwells.co.uk/bookshop/search/?keyword={enc_q}")
    };
    let waterstones_url = if has_isbn {
        format!("https://www.waterstones.com/book/{slug_s}/{author_slug}/{isbn_clean}")
    } else {
        format!("https://www.waterstones.com/books/search/term/{enc_q}")
    };

    // Parallel live price, HTTP 200 verification & retail cover fetch from 7 Dutch/EU stores
    let mut live_prices: std::collections::HashMap<&'static str, (bool, Option<f64>, Option<String>)> =
        std::collections::HashMap::new();
    let mut resolved_cover = if !cover_url.trim().is_empty() {
        cover_url.trim().to_string()
    } else {
        let md_cov = crate::mangadex::fetch_volume_covers_by_title(clean);
        md_cov.get(&(volume.max(1) as u64)).or_else(|| md_cov.get(&0)).cloned().unwrap_or_default()
    };

    if scrape_live && has_isbn {
        let mut targets: Vec<(&'static str, String)> = vec![
            ("standaard", standaard_url.clone()),
            ("stumpel", stumpel_url.clone()),
            ("libris", libris_url.clone()),
            ("athenaeum", athenaeum_url.clone()),
            ("boekenwereld", boekenwereld_direct.clone()),
            ("scifier", scifier_direct.clone()),
        ];
        if !isbn10.is_empty() {
            targets.push(("amazon_nl", amazon_url.clone()));
        }
        let handles: Vec<_> = targets
            .into_iter()
            .map(|(sid, url)| {
                std::thread::spawn(move || {
                    if let Some(html) = curl_get_html(&url, 4) {
                        let price = extract_eur_price_from_html(&html)
                            .map(|p| convert_gbp_if_needed(&html, p));
                        let img = extract_og_image_from_html(&html);
                        (sid, true, price, img)
                    } else {
                        (sid, false, None, None)
                    }
                })
            })
            .collect();

        for h in handles {
            if let Ok((sid, ok_200, price, img)) = h.join() {
                if resolved_cover.is_empty() {
                    if let Some(ref u) = img {
                        resolved_cover = u.clone();
                    }
                }
                live_prices.insert(sid, (ok_200, price, img));
            }
        }
    }

    let resolve_store = |sid: &str, fallback_eur: f64| -> (bool, f64, bool, String) {
        if let Some((ok_200, p_opt, img_opt)) = live_prices.get(sid) {
            let cov = img_opt
                .clone()
                .filter(|u| !u.is_empty())
                .unwrap_or_else(|| resolved_cover.clone());
            if let Some(p) = *p_opt {
                return (*ok_200, p, true, cov);
            }
            return (*ok_200, ((fallback_eur * 100.0).round() / 100.0), false, cov);
        }
        (true, ((fallback_eur * 100.0).round() / 100.0), false, resolved_cover.clone())
    };

    let (ok_standaard, p_standaard, live_standaard, cov_standaard) = resolve_store("standaard", base_eur * 1.06);
    let (ok_stumpel, p_stumpel, live_stumpel, cov_stumpel) = resolve_store("stumpel", base_eur * 1.12);
    let (ok_libris, p_libris, live_libris, cov_libris) = resolve_store("libris", base_eur * 1.14);
    let (ok_athenaeum, p_athenaeum, live_athenaeum, cov_athenaeum) = resolve_store("athenaeum", base_eur * 1.14);
    let (ok_boekenwereld, p_boekenwereld, live_boekenwereld, cov_boekenwereld) = resolve_store("boekenwereld", base_eur * 1.24);
    let (ok_scifier, p_scifier, live_scifier, cov_scifier) = resolve_store("scifier", base_eur * 0.88);
    let (_ok_amazon, p_amazon, live_amazon, cov_amazon) = resolve_store("amazon_nl", base_eur * 0.96);

    // If a direct bookstore URL returned 404 during live verification, fall back safely to exact ISBN search
    let final_standaard_url = if has_isbn && ok_standaard { standaard_url } else { format!("https://www.standaardboekhandel.be/zoeken?q={enc_isbn_or_q}") };
    let final_stumpel_url = if has_isbn && ok_stumpel { stumpel_url } else { format!("https://www.stumpel.nl/catalogsearch/result/?q={enc_isbn_or_q}") };
    let final_libris_url = if has_isbn && ok_libris { libris_url } else { format!("https://libris.nl/zoeken?t={enc_isbn_or_q}") };
    let final_athenaeum_url = if has_isbn && ok_athenaeum { athenaeum_url } else { format!("https://athenaeumscheltema.nl/zoeken?t={enc_isbn_or_q}") };
    let final_boekenwereld_url = if has_isbn && ok_boekenwereld { boekenwereld_direct } else { boekenwereld_fallback };
    let scifier_is_direct = has_isbn && !author.trim().is_empty() && ok_scifier;
    let final_scifier_url = if scifier_is_direct { scifier_direct } else { scifier_fallback };

    let mut offers = vec![
        json!({
            "storeId": "standaard",
            "store": "Standaard Boekhandel",
            "region": "BE / NL Delivery",
            "type": if has_isbn && ok_standaard { "Direct Book Product Page" } else { "Exact ISBN Catalog Match" },
            "estPriceEur": p_standaard,
            "priceLive": live_standaard,
            "directProduct": has_isbn && ok_standaard,
            "shipping": "NL/BE tracked delivery or store pickup",
            "badge": if live_standaard { "LIVE Verified Price" } else { "Direct NL/BE Store" },
            "editionLabel": ed_label,
            "coverUrl": cov_standaard,
            "isbn13": isbn_clean,
            "url": final_standaard_url,
        }),
        json!({
            "storeId": "stumpel",
            "store": "Stumpel Boekhandel",
            "region": "Netherlands",
            "type": if has_isbn && ok_stumpel { "Dutch Bookstore (Direct Product Page)" } else { "Dutch Bookstore (Exact ISBN)" },
            "estPriceEur": p_stumpel,
            "priceLive": live_stumpel,
            "directProduct": has_isbn && ok_stumpel,
            "shipping": "PostNL fast shipping & NL pickup",
            "badge": if live_stumpel { "LIVE Verified Price" } else { "Dutch Direct Page" },
            "editionLabel": ed_label,
            "coverUrl": cov_stumpel,
            "isbn13": isbn_clean,
            "url": final_stumpel_url,
        }),
        json!({
            "storeId": "libris",
            "store": "Libris (Sonneveld & NL Shops)",
            "region": "Netherlands (Local Bookstores)",
            "type": if has_isbn && ok_libris { "Independent NL Bookshop (Direct Page)" } else { "Independent NL Bookshop (Exact ISBN)" },
            "estPriceEur": p_libris,
            "priceLive": live_libris,
            "directProduct": has_isbn && ok_libris,
            "shipping": "Free pickup at local NL bookshop or PostNL",
            "badge": if live_libris { "LIVE Verified Price" } else { "Local NL Bookshop" },
            "editionLabel": ed_label,
            "coverUrl": cov_libris,
            "isbn13": isbn_clean,
            "url": final_libris_url,
        }),
        json!({
            "storeId": "athenaeum",
            "store": "Athenaeum | Scheltema",
            "region": "Amsterdam & Haarlem / NL",
            "type": if has_isbn && ok_athenaeum { "Flagship Dutch Bookstore (Direct Page)" } else { "Flagship Dutch Bookstore (Exact ISBN)" },
            "estPriceEur": p_athenaeum,
            "priceLive": live_athenaeum,
            "directProduct": has_isbn && ok_athenaeum,
            "shipping": "In-store Spui/Rokin/Haarlem or PostNL",
            "badge": if live_athenaeum { "LIVE Verified Price" } else { "Amsterdam Flagship" },
            "editionLabel": ed_label,
            "coverUrl": cov_athenaeum,
            "isbn13": isbn_clean,
            "url": final_athenaeum_url,
        }),
        json!({
            "storeId": "bruna",
            "store": "Bruna",
            "region": "Netherlands",
            "type": "Dutch Bookstore Chain (Direct Page)",
            "estPriceEur": ((base_eur * 1.15) * 100.0).round() / 100.0,
            "priceLive": false,
            "directProduct": has_isbn,
            "shipping": "Delivery or pickup at 250+ NL Bruna shops",
            "badge": if has_isbn { "Direct Product Page" } else { "NL Book Chain" },
            "editionLabel": ed_label,
            "coverUrl": resolved_cover,
            "isbn13": isbn_clean,
            "url": bruna_url,
        }),
        json!({
            "storeId": "amazon_nl",
            "store": "Amazon.nl",
            "region": "Netherlands / EU",
            "type": "Direct ASIN Product Page & Box Sets",
            "estPriceEur": p_amazon,
            "priceLive": live_amazon,
            "directProduct": !isbn10.is_empty(),
            "shipping": "Free Prime / Next-day NL delivery",
            "badge": if live_amazon { "LIVE Verified Price" } else if !isbn10.is_empty() { "Direct Product Page" } else { "Fastest Box Set / Deluxe" },
            "editionLabel": ed_label,
            "coverUrl": cov_amazon,
            "isbn13": isbn_clean,
            "url": amazon_url,
        }),
        json!({
            "storeId": "blackwells",
            "store": "Blackwell's",
            "region": "UK -> Worldwide",
            "type": "Direct ISBN Page (Free EU Shipping)",
            "estPriceEur": ((base_eur * 1.02) * 100.0).round() / 100.0,
            "priceLive": false,
            "directProduct": has_isbn,
            "shipping": "Free shipping to NL/EU included in price",
            "badge": if has_isbn { "Direct + Free Shipping" } else { "Free Shipping Included" },
            "editionLabel": ed_label,
            "coverUrl": resolved_cover,
            "isbn13": isbn_clean,
            "url": blackwells_url,
        }),
        json!({
            "storeId": "waterstones",
            "store": "Waterstones (Kalverstraat AMS)",
            "region": "Amsterdam / UK",
            "type": "Physical Flagship + Direct Book Page",
            "estPriceEur": ((base_eur * 1.16) * 100.0).round() / 100.0,
            "priceLive": false,
            "directProduct": has_isbn,
            "shipping": "Walk-in Kalverstraat 152 or EU order",
            "badge": if has_isbn { "Direct Flagship Page" } else { "Physical Flagship" },
            "editionLabel": ed_label,
            "coverUrl": resolved_cover,
            "isbn13": isbn_clean,
            "url": waterstones_url,
        }),
        json!({
            "storeId": "boekenwereld",
            "store": "Boekenwereld",
            "region": "Netherlands",
            "type": if has_isbn && ok_boekenwereld { "Dutch Online Bookstore (Direct Page)" } else { "Dutch Online Bookstore (Exact ISBN)" },
            "estPriceEur": p_boekenwereld,
            "priceLive": live_boekenwereld,
            "directProduct": has_isbn && ok_boekenwereld,
            "shipping": "PostNL delivery in Netherlands & Belgium",
            "badge": if live_boekenwereld { "LIVE Verified Price" } else { "NL Book Store" },
            "editionLabel": ed_label,
            "coverUrl": cov_boekenwereld,
            "isbn13": isbn_clean,
            "url": final_boekenwereld_url,
        }),
        json!({
            "storeId": "bol",
            "store": "Bol.com",
            "region": "Netherlands / BE",
            "type": "Exact ISBN Lookup on Bol.com",
            "estPriceEur": ((base_eur * 1.10) * 100.0).round() / 100.0,
            "priceLive": false,
            "directProduct": false,
            "shipping": "Next-day NL/BE delivery & Select",
            "badge": if has_isbn { "Exact ISBN Match" } else { "NL Standard Retail" },
            "editionLabel": ed_label,
            "coverUrl": resolved_cover,
            "isbn13": isbn_clean,
            "url": format!("https://www.bol.com/nl/nl/s/?searchtext={enc_isbn_or_q}"),
        }),
        json!({
            "storeId": "scifier",
            "store": "Scifier Books",
            "region": "UK -> EU / NL",
            "type": if scifier_is_direct { "Direct Manga Product Page (EU Tracked)" } else { "Online Manga Specialist" },
            "estPriceEur": p_scifier,
            "priceLive": live_scifier,
            "directProduct": scifier_is_direct,
            "shipping": "Tracked EU delivery (customs pre-paid)",
            "badge": if live_scifier { "LIVE Verified Price" } else { "Best Discount Manga" },
            "editionLabel": ed_label,
            "coverUrl": cov_scifier,
            "isbn13": isbn_clean,
            "url": final_scifier_url,
        }),
        json!({
            "storeId": "archonia",
            "store": "Archonia",
            "region": "BE / NL Specialist",
            "type": "Collector Packaging & Preorders",
            "estPriceEur": ((base_eur * 1.06) * 100.0).round() / 100.0,
            "priceLive": false,
            "directProduct": false,
            "shipping": "Bulletproof collector box packaging",
            "badge": "Mint Collector Box",
            "editionLabel": ed_label,
            "coverUrl": resolved_cover,
            "isbn13": isbn_clean,
            "url": format!("https://www.archonia.com/en-us/search?filter_string={enc_isbn_or_title}"),
        }),
        json!({
            "storeId": "abc",
            "store": "American Book Center (ABC)",
            "region": "Amsterdam & Den Haag",
            "type": "Physical NL Flagship + Online",
            "estPriceEur": ((base_eur * 1.14) * 100.0).round() / 100.0,
            "priceLive": false,
            "directProduct": false,
            "shipping": "In-store pickup Spui / Den Haag or post",
            "badge": "Physical NL Store",
            "editionLabel": ed_label,
            "coverUrl": resolved_cover,
            "isbn13": isbn_clean,
            "url": format!("https://abc.nl/search?q={enc_isbn_or_title}"),
        }),
        json!({
            "storeId": "henk",
            "store": "Henk Comics & Manga (Zeedijk)",
            "region": "Amsterdam",
            "type": "Specialist Comic & Manga Shop",
            "estPriceEur": ((base_eur * 1.18) * 100.0).round() / 100.0,
            "priceLive": false,
            "directProduct": false,
            "shipping": "Walk-in Zeedijk 136 or online order",
            "badge": "NL Specialist Shop",
            "editionLabel": ed_label,
            "coverUrl": resolved_cover,
            "isbn13": isbn_clean,
            "url": format!("https://www.comics.nl/catalogsearch/result/?q={enc_title}"),
        }),
        json!({
            "storeId": "vinted",
            "store": "Vinted (Secondhand & Sets)",
            "region": "EU / NL",
            "type": "Secondhand Volumes & Full Bundles",
            "estPriceEur": ((base_eur * 0.62) * 100.0).round() / 100.0,
            "priceLive": false,
            "directProduct": false,
            "shipping": "EUR 2.99 - 4.99 Buyer Protection",
            "badge": "Cheapest Used / Sets",
            "editionLabel": ed_label,
            "coverUrl": resolved_cover,
            "isbn13": isbn_clean,
            "url": format!("https://www.vinted.nl/catalog?search_text={enc_q}"),
        }),
        json!({
            "storeId": "marktplaats",
            "store": "Marktplaats (NL Local Pickup)",
            "region": "Netherlands",
            "type": "Local Secondhand / Complete Runs",
            "estPriceEur": ((base_eur * 0.68) * 100.0).round() / 100.0,
            "priceLive": false,
            "directProduct": false,
            "shipping": "Local pickup or PostNL",
            "badge": "NL Local Sets",
            "editionLabel": ed_label,
            "coverUrl": resolved_cover,
            "isbn13": isbn_clean,
            "url": format!("https://www.marktplaats.nl/q/{}/", url_encode(&format!("{clean} manga"))),
        }),
        json!({
            "storeId": "buyee",
            "store": "Buyee Japan (Mercari / Mandarake)",
            "region": "Japan -> Worldwide",
            "type": "Original JP Tankobon & Rare Limiteds",
            "estPriceEur": if edition == "boxset" { 82.0 } else if edition == "limited" { 24.5 } else { 5.90 },
            "priceLive": false,
            "directProduct": false,
            "shipping": "JP domestic + international parcel",
            "badge": if edition == "limited" { "Rare JP Exclusives" } else { "Cheapest JP Print" },
            "editionLabel": ed_label,
            "coverUrl": resolved_cover,
            "isbn13": isbn_clean,
            "url": format!("https://buyee.jp/mercari/search?keyword={enc_title}"),
        }),
    ];

    for o in &mut offers {
        let sid = o.get("storeId").and_then(|v| v.as_str()).unwrap_or("");
        let book_p = o.get("estPriceEur").and_then(|v| v.as_f64()).unwrap_or(0.0);
        let (ship_eur, pickup_free, ship_note) = compute_shipping_nl(sid, book_p, edition);
        let total_eur = ((book_p + ship_eur) * 100.0).round() / 100.0;
        o["shippingEur"] = json!(ship_eur);
        o["totalPriceEur"] = json!(total_eur);
        o["pickupFree"] = json!(pickup_free);
        o["shipping"] = json!(ship_note);
    }

    offers.sort_by(|a, b| {
        let ap = a.get("totalPriceEur").and_then(|v| v.as_f64()).unwrap_or(999.0);
        let bp = b.get("totalPriceEur").and_then(|v| v.as_f64()).unwrap_or(999.0);
        ap.partial_cmp(&bp).unwrap_or(std::cmp::Ordering::Equal)
    });

    let live_count = offers
        .iter()
        .filter(|o| o.get("priceLive").and_then(|v| v.as_bool()).unwrap_or(false))
        .count();
    let direct_count = offers
        .iter()
        .filter(|o| o.get("directProduct").and_then(|v| v.as_bool()).unwrap_or(false))
        .count();

    json!({
        "ok": true,
        "title": display_title,
        "author": author_clean,
        "isbn13": isbn_clean,
        "isbn10": isbn10,
        "coverUrl": resolved_cover,
        "edition": edition,
        "editionLabel": ed_label,
        "volume": vol_num,
        "query": full_q,
        "liveCount": live_count,
        "directCount": direct_count,
        "priceNote": if has_isbn {
            format!("ISBN {isbn_clean}: {direct_count} direct bookstore product pages, {live_count} LIVE verified EUR prices. Sorted cheapest to most expensive.")
        } else {
            "Pick an edition above to unlock direct ISBN product links & live Dutch bookstore prices.".to_string()
        },
        "offers": offers,
    })
}

pub fn fetch_live_store_prices(
    title: &str,
    author: &str,
    isbn13: &str,
    edition: &str,
    volume: u32,
    origin: &str,
    cover_url: &str,
) -> Value {
    build_store_matrix(title, author, isbn13, edition, volume, origin, cover_url, true)
}

pub fn build_collector_offers(title: &str, edition: &str, volume: u32, origin: &str) -> Value {
    build_store_matrix(title, "", "", edition, volume, origin, "", false)
}

fn format_fuzzy_date(d: Option<&Value>) -> String {
    let Some(obj) = d else { return "TBA".to_string() };
    let y = obj.get("year").and_then(|v| v.as_i64());
    let m = obj.get("month").and_then(|v| v.as_i64());
    let day = obj.get("day").and_then(|v| v.as_i64());
    let months = ["", "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    match (y, m, day) {
        (Some(yr), Some(mo), Some(dy)) if (1..=12).contains(&mo) => format!("{} {}, {}", months[mo as usize], dy, yr),
        (Some(yr), Some(mo), None) if (1..=12).contains(&mo) => format!("{} {}", months[mo as usize], yr),
        (Some(yr), _, _) => format!("{yr}"),
        _ => "TBA".to_string(),
    }
}

fn strip_html_tags(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut in_tag = false;
    for ch in raw.chars() {
        match ch {
            '<' => in_tag = true,
            '>' => in_tag = false,
            _ if !in_tag => out.push(ch),
            _ => {}
        }
    }
    out.replace("&quot;", "\"")
        .replace("&amp;", "&")
        .replace("&#039;", "'")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

/// Fetches live most-anticipated upcoming Anime, Airing Now Anime, and Upcoming/New Manga, Manhwa & Manhua via AniList GraphQL.
pub fn fetch_upcoming(kind: &str, origin: &str, sort: &str, page: u32) -> Result<Value, String> {
    let pg = page.max(1);
    let media_type = if kind == "manga" || kind == "new_manga" { "MANGA" } else { "ANIME" };
    let status = match kind {
        "airing" => "RELEASING",
        "new_manga" => "RELEASING",
        _ => "NOT_YET_RELEASED",
    };
    let country_arg = match origin.to_lowercase().as_str() {
        "manga" => ", countryOfOrigin: JP",
        "manhwa" => ", countryOfOrigin: KR",
        "manhua" => ", countryOfOrigin: CN",
        _ => "",
    };
    let sort_arg = match sort {
        "date" => "START_DATE",
        "score" => "SCORE_DESC",
        "trending" => "TRENDING_DESC",
        _ => if kind == "new_manga" { "TRENDING_DESC" } else { "POPULARITY_DESC" },
    };

    let gql = format!(
        "query ($page: Int) {{ \
          Page(page: $page, perPage: 30) {{ \
            pageInfo {{ total currentPage hasNextPage }} \
            media(type: {media_type}, status: {status}, sort: [{sort_arg}], isAdult: false{country_arg}) {{ \
              id \
              type \
              format \
              status \
              countryOfOrigin \
              title {{ english romaji native }} \
              description(asHtml: false) \
              startDate {{ year month day }} \
              season \
              seasonYear \
              episodes \
              chapters \
              volumes \
              popularity \
              favourites \
              meanScore \
              genres \
              coverImage {{ extraLarge large }} \
              siteUrl \
              trailer {{ id site }} \
              nextAiringEpisode {{ airingAt timeUntilAiring episode }} \
              studios(isMain: true) {{ nodes {{ name }} }} \
            }} \
          }} \
        }}"
    );

    let payload = json!({
        "query": gql,
        "variables": { "page": pg }
    });
    let raw = curl_post_json("https://graphql.anilist.co", &payload.to_string(), 15)
        .ok_or_else(|| "Could not reach AniList upcoming feed right now.".to_string())?;
    let parsed: Value = serde_json::from_str(&raw).map_err(|_| "Invalid response from AniList.".to_string())?;
    let page_obj = parsed.pointer("/data/Page").ok_or_else(|| "Upcoming feed empty.".to_string())?;
    let total = page_obj.pointer("/pageInfo/total").and_then(|v| v.as_u64()).unwrap_or(0);
    let has_next = page_obj.pointer("/pageInfo/hasNextPage").and_then(|v| v.as_bool()).unwrap_or(false);
    let list = page_obj.get("media").and_then(|v| v.as_array()).cloned().unwrap_or_default();

    let items: Vec<Value> = list
        .iter()
        .map(|m| {
            let id = m.get("id").and_then(|v| v.as_u64()).unwrap_or(0);
            let title = m
                .pointer("/title/english")
                .and_then(|v| v.as_str())
                .filter(|s| !s.trim().is_empty())
                .or_else(|| m.pointer("/title/romaji").and_then(|v| v.as_str()))
                .unwrap_or("Untitled")
                .to_string();
            let country = m.get("countryOfOrigin").and_then(|v| v.as_str()).unwrap_or("JP");
            let mtype = m.get("type").and_then(|v| v.as_str()).unwrap_or("ANIME");
            let format = m.get("format").and_then(|v| v.as_str()).unwrap_or("");
            let origin_lbl = if mtype == "MANGA" {
                match country {
                    "KR" => "Manhwa",
                    "CN" | "TW" => "Manhua",
                    _ => "Manga",
                }
            } else {
                match format {
                    "MOVIE" => "Anime Movie",
                    "OVA" => "OVA",
                    "ONA" => "ONA",
                    _ => "TV Anime",
                }
            };
            let cover = m
                .pointer("/coverImage/extraLarge")
                .or_else(|| m.pointer("/coverImage/large"))
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let studio = m
                .pointer("/studios/nodes/0/name")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let release_label = format_fuzzy_date(m.get("startDate"));
            let season_lbl = match (m.get("season").and_then(|v| v.as_str()), m.get("seasonYear").and_then(|v| v.as_i64())) {
                (Some(s), Some(y)) => format!("{} {y}", s.to_lowercase()),
                _ => String::new(),
            };
            let trailer_url = match (
                m.pointer("/trailer/site").and_then(|v| v.as_str()),
                m.pointer("/trailer/id").and_then(|v| v.as_str()),
            ) {
                (Some("youtube"), Some(tid)) => format!("https://www.youtube.com/watch?v={tid}"),
                _ => String::new(),
            };
            let next_ep = m.get("nextAiringEpisode").and_then(|v| {
                if v.is_null() {
                    None
                } else {
                    let ep = v.get("episode").and_then(|x| x.as_u64()).unwrap_or(1);
                    let secs = v.get("timeUntilAiring").and_then(|x| x.as_u64()).unwrap_or(0);
                    let days = secs / 86400;
                    let hrs = (secs % 86400) / 3600;
                    Some(format!("Ep {ep} in {days}d {hrs}h"))
                }
            });
            let desc = strip_html_tags(m.get("description").and_then(|v| v.as_str()).unwrap_or(""))
                .chars()
                .take(260)
                .collect::<String>();

            json!({
                "id": format!("al-{id}"),
                "anilistId": id,
                "mediaType": mtype,
                "typeLabel": origin_lbl,
                "country": country,
                "title": title,
                "description": desc,
                "cover": cover,
                "releaseDate": release_label,
                "season": season_lbl,
                "studio": studio,
                "popularity": m.get("popularity").and_then(|v| v.as_u64()).unwrap_or(0),
                "favourites": m.get("favourites").and_then(|v| v.as_u64()).unwrap_or(0),
                "score": m.get("meanScore").and_then(|v| v.as_u64()),
                "episodes": m.get("episodes").and_then(|v| v.as_u64()),
                "genres": m.get("genres").cloned().unwrap_or_else(|| json!([])),
                "siteUrl": m.get("siteUrl").and_then(|v| v.as_str()).unwrap_or(""),
                "trailerUrl": trailer_url,
                "nextAiring": next_ep,
            })
        })
        .collect();

    Ok(json!({
        "ok": true,
        "kind": kind,
        "total": total,
        "page": pg,
        "hasNext": has_next,
        "items": items,
    }))
}

/// Fetches upcoming & newest physical English manga / Deluxe / Box Set print editions for pre-ordering.
pub fn fetch_print_preorders(filter: &str) -> Result<Value, String> {
    let q = match filter {
        "deluxe" => "manga deluxe edition hardcover",
        "boxset" => "manga box set complete",
        _ => "manga vol 1 viz media kodansha",
    };

    let url = format!(
        "https://openlibrary.org/search.json?q={}&sort=new&fields=title,author_name,isbn,cover_i,publisher,first_publish_year&limit=32",
        url_encode(q)
    );
    let raw = curl_get(&url, 12).ok_or_else(|| "Could not reach Open Library pre-order catalog.".to_string())?;
    let parsed: Value = serde_json::from_str(&raw).map_err(|_| "Invalid pre-order response.".to_string())?;
    let docs = parsed.get("docs").and_then(|v| v.as_array()).cloned().unwrap_or_default();

    let mut seen: HashSet<String> = HashSet::new();
    let mut items: Vec<Value> = Vec::new();

    for doc in &docs {
        let title = doc.get("title").and_then(|v| v.as_str()).unwrap_or("").trim();
        if title.is_empty() {
            continue;
        }
        let isbns = doc.get("isbn").and_then(|v| v.as_array()).map(|a| a.as_slice()).unwrap_or(&[]);
        let Some(isbn13) = pick_best_isbn13(isbns) else {
            continue;
        };
        if !is_english_isbn(&isbn13) || !seen.insert(isbn13.clone()) {
            continue;
        }
        let author = doc
            .pointer("/author_name/0")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let publisher = doc
            .pointer("/publisher/0")
            .and_then(|v| v.as_str())
            .unwrap_or("English Print")
            .to_string();
        let year = doc.get("first_publish_year").and_then(|v| v.as_i64()).unwrap_or(2026);
        if year < 2024 {
            continue;
        }
        let cover_url = match doc.get("cover_i").and_then(|v| v.as_u64()) {
            Some(cid) => format!("https://covers.openlibrary.org/b/id/{cid}-M.jpg?default=false"),
            None => String::new(),
        };
        let lower_t = title.to_lowercase();
        let edition = if lower_t.contains("box set") || lower_t.contains("complete") {
            "boxset"
        } else if lower_t.contains("deluxe") || lower_t.contains("hardcover") || lower_t.contains("omnibus") || lower_t.contains("definitive") {
            "deluxe"
        } else {
            "single"
        };
        let type_lbl = match edition {
            "boxset" => "Box Set Print",
            "deluxe" => "Deluxe Hardcover",
            _ => "Print Edition",
        };
        items.push(json!({
            "id": format!("pr-{isbn13}"),
            "title": title,
            "author": author,
            "publisher": publisher,
            "isbn13": isbn13,
            "edition": edition,
            "typeLabel": type_lbl,
            "releaseDate": format!("{year} Print"),
            "cover": cover_url,
            "mediaType": "PRINT",
        }));
    }

    // Sort newest year first
    items.sort_by(|a, b| {
        let ya = a.get("releaseDate").and_then(|v| v.as_str()).unwrap_or("");
        let yb = b.get("releaseDate").and_then(|v| v.as_str()).unwrap_or("");
        yb.cmp(ya)
    });
    items.truncate(24);

    Ok(json!({
        "ok": true,
        "filter": filter,
        "count": items.len(),
        "items": items,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn converts_isbn13_to_isbn10_and_builds_slugs() {
        assert_eq!(isbn13_to_isbn10("9781974747245").as_deref(), Some("1974747247"));
        assert_eq!(isbn13_to_isbn10("9781506711980").as_deref(), Some("1506711987"));
        assert_eq!(slugify_single("Kagurabachi, Vol. 1"), "kagurabachi-vol-1");
        assert_eq!(slugify_libris("Kagurabachi, Vol. 1"), "kagurabachi--vol-1");
    }

    #[test]
    fn builds_direct_product_urls_for_17_stores_sorted_cheapest_first() {
        let res = build_store_matrix(
            "Kagurabachi, Vol. 1",
            "Takeru Hokazono",
            "9781974747245",
            "single",
            1,
            "Manga",
            "https://covers.openlibrary.org/b/id/14617789-M.jpg",
            false,
        );
        let offers = res["offers"].as_array().unwrap();
        assert_eq!(offers.len(), 17);
        for w in offers.windows(2) {
            let p0 = w[0]["totalPriceEur"].as_f64().unwrap();
            let p1 = w[1]["totalPriceEur"].as_f64().unwrap();
            assert!(p0 <= p1, "Offers must be sorted cheapest total (incl. shipping) first: {p0} > {p1}");
        }
        let by_id = |id: &str| offers.iter().find(|o| o["storeId"] == id).unwrap();
        assert_eq!(by_id("blackwells")["shippingEur"].as_f64().unwrap(), 0.0);
        assert!(by_id("scifier")["shippingEur"].as_f64().unwrap() > 0.0);
        assert!(by_id("buyee")["shippingEur"].as_f64().unwrap() >= 15.0);
        assert_eq!(
            by_id("athenaeum")["url"].as_str().unwrap(),
            "https://athenaeumscheltema.nl/a/takeru-hokazono/kagurabachi--vol-1/9781974747245"
        );
        assert_eq!(
            by_id("stumpel")["url"].as_str().unwrap(),
            "https://www.stumpel.nl/kagurabachi-vol-1-9781974747245"
        );
        assert_eq!(
            by_id("libris")["url"].as_str().unwrap(),
            "https://libris.nl/sonneveld/a/takeru-hokazono/kagurabachi--vol-1/9781974747245"
        );
        assert_eq!(
            by_id("bruna")["url"].as_str().unwrap(),
            "https://www.bruna.nl/engelse-boeken/kagurabachi-vol-1-9781974747245"
        );
        assert_eq!(
            by_id("amazon_nl")["url"].as_str().unwrap(),
            "https://www.amazon.nl/dp/1974747247"
        );
        assert_eq!(
            by_id("blackwells")["url"].as_str().unwrap(),
            "https://blackwells.co.uk/bookshop/product/9781974747245"
        );
        assert_eq!(
            by_id("scifier")["url"].as_str().unwrap(),
            "https://scifier.com/kagurabachi-vol-1-takeru-hokazono-9781974747245/"
        );
        assert!(is_english_isbn("9781974747245"));
        assert!(!is_english_isbn("9788467947397"));
    }

    #[test]
    fn box_sets_unlock_free_nl_shipping_and_apply_heavy_international_rates() {
        let res = build_collector_offers("Chainsaw Man", "boxset", 1, "Manga");
        let offers = res["offers"].as_array().unwrap();
        let by_id = |id: &str| offers.iter().find(|o| o["storeId"] == id).unwrap();
        for free_store in [
            "blackwells", "amazon_nl", "bol", "libris", "bruna",
            "athenaeum", "stumpel", "standaard", "boekenwereld",
            "abc", "henk", "archonia",
        ] {
            assert_eq!(
                by_id(free_store)["shippingEur"].as_f64().unwrap(),
                0.0,
                "{free_store} should have free shipping on box sets"
            );
        }
        assert_eq!(by_id("scifier")["shippingEur"].as_f64().unwrap(), 9.95);
        assert_eq!(by_id("waterstones")["shippingEur"].as_f64().unwrap(), 14.95);
        assert_eq!(by_id("buyee")["shippingEur"].as_f64().unwrap(), 34.0);
    }
}
