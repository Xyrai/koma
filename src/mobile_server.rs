use serde_json::{json, Value};
use std::fs;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream, UdpSocket};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::thread;
use std::time::Duration;

static SERVER_RUNNING: AtomicBool = AtomicBool::new(false);
static SERVER_INFO: std::sync::OnceLock<Mutex<Option<(String, u16)>>> = std::sync::OnceLock::new();

fn info_lock() -> &'static Mutex<Option<(String, u16)>> {
    SERVER_INFO.get_or_init(|| Mutex::new(None))
}

pub fn detect_lan_ip() -> String {
    if let Ok(sock) = UdpSocket::bind("0.0.0.0:0") {
        if sock.connect("8.8.8.8:80").is_ok() {
            if let Ok(addr) = sock.local_addr() {
                return addr.ip().to_string();
            }
        }
    }
    "127.0.0.1".to_string()
}

fn static_asset(path: &str) -> Option<(&'static str, &'static [u8])> {
    match path {
        "/" | "/index.html" => Some(("text/html; charset=utf-8", include_bytes!("../ui/index.html"))),
        "/styles.css" => Some(("text/css; charset=utf-8", include_bytes!("../ui/styles.css"))),
        "/manifest.json" => Some(("application/manifest+json; charset=utf-8", include_bytes!("../ui/manifest.json"))),
        "/sw.js" => Some(("application/javascript; charset=utf-8", include_bytes!("../ui/sw.js"))),
        "/icon-192.png" => Some(("image/png", include_bytes!("../ui/icon-192.png"))),
        "/icon-512.png" => Some(("image/png", include_bytes!("../ui/icon-512.png"))),
        "/js/qr_mini.js" => Some(("application/javascript; charset=utf-8", include_bytes!("../ui/js/qr_mini.js"))),
        "/js/app.js" => Some(("application/javascript; charset=utf-8", include_bytes!("../ui/js/app.js"))),
        _ => None,
    }
}

fn url_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(hex) = std::str::from_utf8(&bytes[i + 1..i + 3]) {
                if let Ok(v) = u8::from_str_radix(hex, 16) {
                    out.push(v);
                    i += 3;
                    continue;
                }
            }
        }
        if bytes[i] == b'+' {
            out.push(b' ');
        } else {
            out.push(bytes[i]);
        }
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

fn query_param(raw_path: &str, key: &str) -> String {
    let Some((_, qs)) = raw_path.split_once('?') else {
        return String::new();
    };
    for pair in qs.split('&') {
        if let Some((k, v)) = pair.split_once('=') {
            if k == key {
                return url_decode(v);
            }
        }
    }
    String::new()
}

fn send_response(stream: &mut TcpStream, status: &str, content_type: &str, body: &[u8], cache: &str) {
    let header = format!(
        "HTTP/1.1 {status}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nCache-Control: {cache}\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Methods: GET, POST, OPTIONS\r\nAccess-Control-Allow-Headers: Content-Type\r\nConnection: close\r\n\r\n",
        body.len()
    );
    let _ = stream.write_all(header.as_bytes());
    let _ = stream.write_all(body);
    let _ = stream.flush();
}

fn handle_client(mut stream: TcpStream, save_path: &PathBuf) {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(6)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(15)));

    let mut buf = Vec::with_capacity(8192);
    let mut chunk = [0u8; 4096];
    let mut header_end: Option<usize> = None;
    let mut content_len: usize = 0;

    loop {
        match stream.read(&mut chunk) {
            Ok(0) => break,
            Ok(n) => {
                buf.extend_from_slice(&chunk[..n]);
                if buf.len() > 8 * 1024 * 1024 {
                    send_response(&mut stream, "413 Payload Too Large", "text/plain", b"Too large", "no-cache");
                    return;
                }
                if header_end.is_none() {
                    if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                        header_end = Some(pos + 4);
                        let hdr_str = String::from_utf8_lossy(&buf[..pos]);
                        for line in hdr_str.lines() {
                            if let Some((k, v)) = line.split_once(':') {
                                if k.trim().eq_ignore_ascii_case("content-length") {
                                    content_len = v.trim().parse::<usize>().unwrap_or(0);
                                }
                            }
                        }
                    }
                }
                if let Some(he) = header_end {
                    if buf.len() >= he + content_len {
                        break;
                    }
                }
            }
            Err(_) => break,
        }
    }

    let Some(he) = header_end else { return };
    let hdr_str = String::from_utf8_lossy(&buf[..he]);
    let first_line = hdr_str.lines().next().unwrap_or("");
    let mut parts = first_line.split_whitespace();
    let method = parts.next().unwrap_or("GET");
    let raw_path = parts.next().unwrap_or("/");
    let path = raw_path.split('?').next().unwrap_or("/");

    if method == "OPTIONS" {
        send_response(&mut stream, "204 No Content", "text/plain", b"", "no-cache");
        return;
    }

    // Serve downloaded offline chapter pages directly from disk at 0ms
    if let Some(rest) = path.strip_prefix("/offline/") {
        if method == "GET" {
            let base_dir = save_path.parent().map(|p| p.to_path_buf()).unwrap_or_else(|| PathBuf::from("."));
            if let Some((safe_id, stem)) = rest.split_once('/') {
                if let Some((mime, bytes)) = crate::offline::read_offline_page(&base_dir, safe_id, stem) {
                    send_response(&mut stream, "200 OK", &mime, &bytes, "public, max-age=31536000");
                    return;
                }
            }
            send_response(&mut stream, "404 Not Found", "text/plain", b"Offline page not found", "no-cache");
            return;
        }
    }

    // Ultra-fast binary image proxy for MangaDex covers & HD chapter pages (no CORS / no Referer blocks!)
    if path == "/img" && method == "GET" {
        let img_url = query_param(raw_path, "url");
        match crate::mangadex::fetch_proxied_image(&img_url) {
            Ok((mime, bytes)) => {
                send_response(&mut stream, "200 OK", &mime, &bytes, "public, max-age=86400");
            }
            Err(_) => {
                send_response(&mut stream, "404 Not Found", "text/plain", b"Image unavailable", "no-cache");
            }
        }
        return;
    }

    if path == "/api/manga/search" && method == "GET" {
        let genres_raw = query_param(raw_path, "genres");
        let genres: Vec<String> = genres_raw
            .split(',')
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .collect();
        let params = crate::mangadex::SearchParams {
            query: query_param(raw_path, "q"),
            origin: query_param(raw_path, "origin"),
            genres,
            match_all_genres: query_param(raw_path, "matchAll") == "1",
            language: query_param(raw_path, "lang"),
            status: query_param(raw_path, "status"),
            sort: query_param(raw_path, "sort"),
            limit: query_param(raw_path, "limit").parse().unwrap_or(36),
            offset: query_param(raw_path, "offset").parse().unwrap_or(0),
        };
        let res = crate::mangadex::search_manga(&params)
            .unwrap_or_else(|e| json!({ "ok": false, "error": e, "items": [], "total": 0 }));
        let body = serde_json::to_string(&res).unwrap_or_else(|_| "{}".to_string());
        send_response(&mut stream, "200 OK", "application/json; charset=utf-8", body.as_bytes(), "no-cache");
        return;
    }

    if path == "/api/manga/chapters" && method == "GET" {
        let mid = query_param(raw_path, "id");
        let title = query_param(raw_path, "title");
        let alts_raw = query_param(raw_path, "alts");
        let alts: Vec<String> = alts_raw
            .split("||")
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .collect();
        let lang = query_param(raw_path, "lang");
        let order = query_param(raw_path, "order");
        let offset = query_param(raw_path, "offset").parse().unwrap_or(0);
        let limit = query_param(raw_path, "limit").parse().unwrap_or(100);
        let res = crate::reader_sources::get_chapters_smart(&mid, &title, &alts, &lang, &order, offset, limit)
            .unwrap_or_else(|e| json!({ "ok": false, "error": e, "chapters": [] }));
        let body = serde_json::to_string(&res).unwrap_or_else(|_| "{}".to_string());
        send_response(&mut stream, "200 OK", "application/json; charset=utf-8", body.as_bytes(), "no-cache");
        return;
    }

    if path == "/api/manga/pages" && method == "GET" {
        let cid = query_param(raw_path, "id");
        let saver = query_param(raw_path, "saver") == "1";
        let base_dir = save_path.parent().map(|p| p.to_path_buf()).unwrap_or_else(|| PathBuf::from("."));
        let res = crate::offline::get_offline_pages_meta(&base_dir, &cid)
            .unwrap_or_else(|| {
                crate::reader_sources::get_chapter_pages_smart(&cid, saver)
                    .unwrap_or_else(|e| json!({ "ok": false, "error": e, "pages": [] }))
            });
        let body = serde_json::to_string(&res).unwrap_or_else(|_| "{}".to_string());
        send_response(&mut stream, "200 OK", "application/json; charset=utf-8", body.as_bytes(), "no-cache");
        return;
    }

    if path == "/api/downloads" && method == "GET" {
        let base_dir = save_path.parent().map(|p| p.to_path_buf()).unwrap_or_else(|| PathBuf::from("."));
        let res = crate::offline::list_downloads(&base_dir);
        let body = serde_json::to_string(&res).unwrap_or_else(|_| "{}".to_string());
        send_response(&mut stream, "200 OK", "application/json; charset=utf-8", body.as_bytes(), "no-cache");
        return;
    }

    if path == "/api/downloads/add" && method == "POST" {
        let base_dir = save_path.parent().map(|p| p.to_path_buf()).unwrap_or_else(|| PathBuf::from("."));
        let body_bytes = &buf[he..buf.len().min(he + content_len)];
        let res = if let Ok(p) = serde_json::from_slice::<Value>(body_bytes) {
            crate::offline::download_chapter(
                &base_dir,
                p.get("mangaId").and_then(|v| v.as_str()).unwrap_or(""),
                p.get("mangaTitle").and_then(|v| v.as_str()).unwrap_or(""),
                p.get("mangaCover").and_then(|v| v.as_str()).unwrap_or(""),
                p.get("chapterId").and_then(|v| v.as_str()).unwrap_or(""),
                p.get("chapterNum").and_then(|v| v.as_str()).unwrap_or("1"),
                p.get("dataSaver").and_then(|v| v.as_bool()).unwrap_or(false),
            ).unwrap_or_else(|e| json!({ "ok": false, "error": e }))
        } else {
            json!({ "ok": false, "error": "Invalid JSON" })
        };
        let body = serde_json::to_string(&res).unwrap_or_else(|_| "{}".to_string());
        send_response(&mut stream, "200 OK", "application/json; charset=utf-8", body.as_bytes(), "no-cache");
        return;
    }

    if path == "/api/downloads/delete" && method == "POST" {
        let base_dir = save_path.parent().map(|p| p.to_path_buf()).unwrap_or_else(|| PathBuf::from("."));
        let body_bytes = &buf[he..buf.len().min(he + content_len)];
        let res = if let Ok(p) = serde_json::from_slice::<Value>(body_bytes) {
            crate::offline::delete_download(
                &base_dir,
                p.get("chapterId").and_then(|v| v.as_str()).unwrap_or(""),
            ).unwrap_or_else(|e| json!({ "ok": false, "error": e }))
        } else {
            json!({ "ok": false, "error": "Invalid JSON" })
        };
        let body = serde_json::to_string(&res).unwrap_or_else(|_| "{}".to_string());
        send_response(&mut stream, "200 OK", "application/json; charset=utf-8", body.as_bytes(), "no-cache");
        return;
    }

    if path == "/api/saved/updates" && method == "POST" {
        let body_bytes = &buf[he..buf.len().min(he + content_len)];
        let items = serde_json::from_slice::<Value>(body_bytes)
            .ok()
            .and_then(|v| v.get("items").and_then(|a| a.as_array()).cloned())
            .unwrap_or_default();
        let res = crate::reader_sources::check_saved_updates(items);
        let body = serde_json::to_string(&res).unwrap_or_else(|_| "{}".to_string());
        send_response(&mut stream, "200 OK", "application/json; charset=utf-8", body.as_bytes(), "no-cache");
        return;
    }

    if path == "/api/upcoming/preorders" && method == "GET" {
        let filter = query_param(raw_path, "filter");
        let res = crate::collector::fetch_print_preorders(if filter.is_empty() { "all" } else { &filter })
            .unwrap_or_else(|e| json!({ "ok": false, "error": e, "items": [] }));
        let body = serde_json::to_string(&res).unwrap_or_else(|_| "{}".to_string());
        send_response(&mut stream, "200 OK", "application/json; charset=utf-8", body.as_bytes(), "no-cache");
        return;
    }

    if path == "/api/collector/offers" && method == "GET" {
        let title = query_param(raw_path, "title");
        let edition = query_param(raw_path, "edition");
        let vol = query_param(raw_path, "vol").parse().unwrap_or(1);
        let origin = query_param(raw_path, "origin");
        let res = crate::collector::build_collector_offers(&title, if edition.is_empty() { "single" } else { &edition }, vol, &origin);
        let body = serde_json::to_string(&res).unwrap_or_else(|_| "{}".to_string());
        send_response(&mut stream, "200 OK", "application/json; charset=utf-8", body.as_bytes(), "no-cache");
        return;
    }

    if path == "/api/collector/editions" && method == "GET" {
        let title = query_param(raw_path, "title");
        let edition = query_param(raw_path, "edition");
        let author = query_param(raw_path, "author");
        let res = crate::collector::resolve_physical_editions(
            &title,
            if edition.is_empty() { "single" } else { &edition },
            &author,
        ).unwrap_or_else(|e| json!({ "ok": false, "error": e, "editions": [] }));
        let body = serde_json::to_string(&res).unwrap_or_else(|_| "{}".to_string());
        send_response(&mut stream, "200 OK", "application/json; charset=utf-8", body.as_bytes(), "no-cache");
        return;
    }

    if path == "/api/collector/live-prices" && method == "GET" {
        let title = query_param(raw_path, "title");
        let author = query_param(raw_path, "author");
        let isbn13 = query_param(raw_path, "isbn13");
        let edition = query_param(raw_path, "edition");
        let vol = query_param(raw_path, "vol").parse().unwrap_or(1);
        let origin = query_param(raw_path, "origin");
        let cover = query_param(raw_path, "cover");
        let res = crate::collector::fetch_live_store_prices(
            &title,
            &author,
            &isbn13,
            if edition.is_empty() { "single" } else { &edition },
            vol,
            if origin.is_empty() { "Manga" } else { &origin },
            &cover,
        );
        let body = serde_json::to_string(&res).unwrap_or_else(|_| "{}".to_string());
        send_response(&mut stream, "200 OK", "application/json; charset=utf-8", body.as_bytes(), "no-cache");
        return;
    }

    if path == "/api/collector/stores" && method == "GET" {
        let q = query_param(raw_path, "q");
        let rad = query_param(raw_path, "radius").parse::<f64>().ok();
        let res = crate::collector::find_nearby_manga_stores(&q, rad)
            .unwrap_or_else(|e| json!({ "ok": false, "error": e, "stores": [] }));
        let body = serde_json::to_string(&res).unwrap_or_else(|_| "{}".to_string());
        send_response(&mut stream, "200 OK", "application/json; charset=utf-8", body.as_bytes(), "no-cache");
        return;
    }

    if path == "/api/upcoming" && method == "GET" {
        let kind = query_param(raw_path, "kind");
        let origin = query_param(raw_path, "origin");
        let sort = query_param(raw_path, "sort");
        let page = query_param(raw_path, "page").parse().unwrap_or(1);
        let res = crate::collector::fetch_upcoming(
            if kind.is_empty() { "anime" } else { &kind },
            if origin.is_empty() { "all" } else { &origin },
            if sort.is_empty() { "popular" } else { &sort },
            page,
        ).unwrap_or_else(|e| json!({ "ok": false, "error": e, "items": [] }));
        let body = serde_json::to_string(&res).unwrap_or_else(|_| "{}".to_string());
        send_response(&mut stream, "200 OK", "application/json; charset=utf-8", body.as_bytes(), "no-cache");
        return;
    }

    if path == "/api/state" {
        if method == "GET" {
            let body = if save_path.is_file() {
                fs::read_to_string(save_path).unwrap_or_else(|_| "{}".to_string())
            } else {
                "{}".to_string()
            };
            send_response(&mut stream, "200 OK", "application/json; charset=utf-8", body.as_bytes(), "no-cache");
            return;
        }
        if method == "POST" {
            let body_bytes = &buf[he..buf.len().min(he + content_len)];
            if let Ok(parsed) = serde_json::from_slice::<Value>(body_bytes) {
                if let Ok(pretty) = serde_json::to_string_pretty(&parsed) {
                    let _ = fs::write(save_path, pretty);
                    send_response(&mut stream, "200 OK", "application/json", br#"{"ok":true}"#, "no-cache");
                    return;
                }
            }
            send_response(&mut stream, "400 Bad Request", "application/json", br#"{"ok":false}"#, "no-cache");
            return;
        }
    }

    if let Some((mime, bytes)) = static_asset(path) {
        send_response(&mut stream, "200 OK", mime, bytes, "no-cache");
    } else {
        send_response(&mut stream, "404 Not Found", "text/plain", b"Not Found", "no-cache");
    }
}

pub fn start_server(save_path: PathBuf) -> Value {
    if SERVER_RUNNING.load(Ordering::SeqCst) {
        if let Ok(guard) = info_lock().lock() {
            if let Some((ip, port)) = guard.as_ref() {
                return json!({
                    "ok": true,
                    "running": true,
                    "ip": ip,
                    "port": port,
                    "localUrl": format!("http://127.0.0.1:{port}"),
                    "lanUrl": format!("http://{ip}:{port}"),
                });
            }
        }
    }

    let mut listener_opt = None;
    let mut chosen_port: u16 = 49811;
    for port in 49811..49840 {
        if let Ok(l) = TcpListener::bind(("0.0.0.0", port)) {
            chosen_port = port;
            listener_opt = Some(l);
            break;
        }
    }
    let Some(listener) = listener_opt else {
        return json!({ "ok": false, "running": false, "error": "Could not bind local server port." });
    };

    let ip = detect_lan_ip();
    SERVER_RUNNING.store(true, Ordering::SeqCst);
    if let Ok(mut guard) = info_lock().lock() {
        *guard = Some((ip.clone(), chosen_port));
    }

    let _ = listener.set_nonblocking(true);
    thread::spawn(move || {
        while SERVER_RUNNING.load(Ordering::SeqCst) {
            match listener.accept() {
                Ok((stream, _)) => {
                    let sp = save_path.clone();
                    thread::spawn(move || {
                        let _ = stream.set_nonblocking(false);
                        handle_client(stream, &sp);
                    });
                }
                Err(ref e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                    thread::sleep(Duration::from_millis(25));
                }
                Err(_) => {
                    thread::sleep(Duration::from_millis(80));
                }
            }
        }
    });

    json!({
        "ok": true,
        "running": true,
        "ip": ip,
        "port": chosen_port,
        "localUrl": format!("http://127.0.0.1:{chosen_port}"),
        "lanUrl": format!("http://{ip}:{chosen_port}"),
    })
}

pub fn get_server_info() -> Value {
    if SERVER_RUNNING.load(Ordering::SeqCst) {
        if let Ok(guard) = info_lock().lock() {
            if let Some((ip, port)) = guard.as_ref() {
                return json!({
                    "ok": true,
                    "running": true,
                    "ip": ip,
                    "port": port,
                    "localUrl": format!("http://127.0.0.1:{port}"),
                    "lanUrl": format!("http://{ip}:{port}"),
                });
            }
        }
    }
    json!({ "ok": false, "running": false })
}
