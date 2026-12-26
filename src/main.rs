#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod collector;
mod mangadex;
mod mobile_server;
mod offline;
mod reader_sources;

use serde_json::{json, Value};
use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;

#[derive(Default)]
struct SavedWindowBounds {
    normal_rect: Option<(i32, i32, i32, i32)>,
    is_workarea_max: bool,
}

static WIN_STATE: std::sync::OnceLock<Mutex<SavedWindowBounds>> = std::sync::OnceLock::new();

fn win_state() -> &'static Mutex<SavedWindowBounds> {
    WIN_STATE.get_or_init(|| Mutex::new(SavedWindowBounds::default()))
}

#[cfg(windows)]
fn focus_existing_instance_if_running() -> bool {
    extern "system" {
        fn CreateMutexW(attrs: *const std::ffi::c_void, initial_owner: i32, name: *const u16) -> *mut std::ffi::c_void;
        fn GetLastError() -> u32;
        fn FindWindowW(class_name: *const u16, window_name: *const u16) -> *mut std::ffi::c_void;
        fn ShowWindow(hwnd: *mut std::ffi::c_void, cmd_show: i32) -> i32;
        fn SetForegroundWindow(hwnd: *mut std::ffi::c_void) -> i32;
    }
    const ERROR_ALREADY_EXISTS: u32 = 183;
    const SW_RESTORE: i32 = 9;
    let mutex_name: Vec<u16> = "Global\\KomaMangaSingleInstance\0".encode_utf16().collect();
    let title: Vec<u16> = "Koma\0".encode_utf16().collect();
    unsafe {
        let handle = CreateMutexW(std::ptr::null(), 1, mutex_name.as_ptr());
        if !handle.is_null() && GetLastError() == ERROR_ALREADY_EXISTS {
            let hwnd = FindWindowW(std::ptr::null(), title.as_ptr());
            if !hwnd.is_null() {
                ShowWindow(hwnd, SW_RESTORE);
                SetForegroundWindow(hwnd);
            }
            return true;
        }
    }
    false
}

#[cfg(not(windows))]
fn focus_existing_instance_if_running() -> bool { false }

#[cfg(windows)]
#[allow(dead_code)]
mod win32_win {
    use std::ffi::c_void;
    #[repr(C)]
    #[derive(Clone, Copy, Default)]
    pub struct Rect { pub left: i32, pub top: i32, pub right: i32, pub bottom: i32 }
    #[repr(C)]
    #[derive(Clone, Copy, Default)]
    struct Point { x: i32, y: i32 }
    #[repr(C)]
    struct MonitorInfo { cb_size: u32, rc_monitor: Rect, rc_work: Rect, dw_flags: u32 }

    extern "system" {
        fn MonitorFromWindow(hwnd: *mut c_void, dw_flags: u32) -> *mut c_void;
        fn GetMonitorInfoW(hmonitor: *mut c_void, lpmi: *mut MonitorInfo) -> i32;
        fn GetWindowRect(hwnd: *mut c_void, lp_rect: *mut Rect) -> i32;
        fn GetClientRect(hwnd: *mut c_void, lp_rect: *mut Rect) -> i32;
        fn ClientToScreen(hwnd: *mut c_void, lp_point: *mut Point) -> i32;
        fn GetCursorPos(lp_point: *mut Point) -> i32;
        fn SetWindowPos(hwnd: *mut c_void, after: *mut c_void, x: i32, y: i32, cx: i32, cy: i32, flags: u32) -> i32;
    }

    #[link(name = "dwmapi")]
    extern "system" {
        fn DwmGetWindowAttribute(hwnd: *mut c_void, attr: u32, pv: *mut c_void, cb: u32) -> i32;
    }

    const MONITOR_DEFAULTTONEAREST: u32 = 2;
    const DWMWA_EXTENDED_FRAME_BOUNDS: u32 = 9;
    const SWP_NOZORDER: u32 = 0x0004;
    const SWP_NOACTIVATE: u32 = 0x0010;
    const SWP_FRAMECHANGED: u32 = 0x0020;

    pub fn get_outer_rect(window: &tauri::Window) -> Option<(i32, i32, i32, i32)> {
        let hwnd = window.hwnd().ok()?.0;
        let mut r = Rect::default();
        unsafe {
            if GetWindowRect(hwnd, &mut r) != 0 {
                return Some((r.left, r.top, (r.right - r.left).max(380), (r.bottom - r.top).max(620)));
            }
        }
        None
    }

    fn get_visible_insets(hwnd: *mut c_void) -> (i32, i32, i32, i32) {
        let mut win = Rect::default();
        let mut cli = Rect::default();
        unsafe {
            if GetWindowRect(hwnd, &mut win) == 0 || GetClientRect(hwnd, &mut cli) == 0 {
                return (0, 0, 0, 0);
            }
            let mut tl = Point { x: cli.left, y: cli.top };
            let mut br = Point { x: cli.right, y: cli.bottom };
            if ClientToScreen(hwnd, &mut tl) != 0 && ClientToScreen(hwnd, &mut br) != 0 {
                let mut l = (tl.x - win.left).max(0);
                let mut t = (tl.y - win.top).max(0);
                let mut r = (win.right - br.x).max(0);
                let mut b = (win.bottom - br.y).max(0);
                let mut ext = Rect::default();
                if DwmGetWindowAttribute(hwnd, DWMWA_EXTENDED_FRAME_BOUNDS, &mut ext as *mut Rect as *mut c_void, std::mem::size_of::<Rect>() as u32) == 0 {
                    l = l.max((ext.left - win.left).max(0));
                    t = t.max((ext.top - win.top).max(0));
                    r = r.max((win.right - ext.right).max(0));
                    b = b.max((win.bottom - ext.bottom).max(0));
                }
                return (l, t, r, b);
            }
        }
        (0, 0, 0, 0)
    }

    pub fn get_monitor_work(window: &tauri::Window) -> Option<Rect> {
        let hwnd = window.hwnd().ok()?.0;
        unsafe {
            let hm = MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST);
            if hm.is_null() { return None; }
            let mut mi = MonitorInfo {
                cb_size: std::mem::size_of::<MonitorInfo>() as u32,
                rc_monitor: Rect::default(),
                rc_work: Rect::default(),
                dw_flags: 0,
            };
            if GetMonitorInfoW(hm, &mut mi) != 0 { Some(mi.rc_work) } else { None }
        }
    }

    pub fn set_visible_bounds(window: &tauri::Window, target: Rect) -> bool {
        let Ok(hwnd) = window.hwnd() else { return false };
        let (l, t, r, b) = get_visible_insets(hwnd.0);
        let x = target.left - l;
        let y = target.top - t;
        let w = (target.right - target.left) + l + r;
        let h = (target.bottom - target.top) + t + b;
        unsafe { SetWindowPos(hwnd.0, std::ptr::null_mut(), x, y, w, h, SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED) != 0 }
    }

    pub fn set_outer_rect(window: &tauri::Window, x: i32, y: i32, w: i32, h: i32) {
        if let Ok(hwnd) = window.hwnd() {
            unsafe { let _ = SetWindowPos(hwnd.0, std::ptr::null_mut(), x, y, w, h, SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED); }
        }
    }

    pub fn restore_under_cursor(window: &tauri::Window, w: i32, h: i32) {
        let mut pt = Point::default();
        unsafe {
            if GetCursorPos(&mut pt) != 0 {
                set_outer_rect(window, pt.x - w / 2, (pt.y - 22).max(0), w, h);
            }
        }
    }
}

fn app_data_dir() -> PathBuf {
    let base = dirs::data_dir().unwrap_or_else(|| PathBuf::from("."));
    let dir = base.join("Koma");
    let _ = fs::create_dir_all(&dir);
    dir
}

fn state_path() -> PathBuf {
    app_data_dir().join("state.json")
}

#[tauri::command]
fn load_state() -> Value {
    let p = state_path();
    let mobile = mobile_server::start_server(p.clone());
    let state = if p.is_file() {
        fs::read_to_string(&p)
            .ok()
            .and_then(|s| serde_json::from_str::<Value>(&s).ok())
            .unwrap_or_else(|| json!({}))
    } else {
        json!({})
    };
    json!({ "ok": true, "state": state, "server": mobile })
}

#[tauri::command]
fn save_state(state: Value) -> Result<Value, String> {
    let p = state_path();
    let pretty = serde_json::to_string_pretty(&state).map_err(|e| e.to_string())?;
    fs::write(&p, pretty).map_err(|e| e.to_string())?;
    Ok(json!({ "ok": true }))
}

fn sanitize_backup_filename(raw: &str) -> String {
    let cleaned: String = raw
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_' || *c == '.')
        .collect();
    if cleaned.is_empty() || !cleaned.ends_with(".json") {
        "koma-backup.json".to_string()
    } else {
        cleaned
    }
}

#[tauri::command]
fn export_backup(payload: Value, filename: Option<String>) -> Result<Value, String> {
    let dir = dirs::download_dir().unwrap_or_else(app_data_dir);
    let _ = fs::create_dir_all(&dir);
    let base_name = sanitize_backup_filename(filename.as_deref().unwrap_or("koma-backup.json"));
    let mut target = dir.join(&base_name);
    if target.exists() {
        let stem = base_name.trim_end_matches(".json");
        for idx in 2..=99 {
            let cand = dir.join(format!("{stem}-{idx}.json"));
            if !cand.exists() {
                target = cand;
                break;
            }
        }
    }
    let pretty = serde_json::to_string_pretty(&payload).map_err(|e| e.to_string())?;
    fs::write(&target, pretty).map_err(|e| format!("Could not write backup file: {e}"))?;
    let final_name = target
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or(base_name);
    Ok(json!({
        "ok": true,
        "filename": final_name,
        "path": target.to_string_lossy().to_string(),
    }))
}

#[tauri::command]
fn get_server_info() -> Value {
    mobile_server::get_server_info()
}

#[tauri::command]
async fn search_manga(
    query: Option<String>,
    origin: Option<String>,
    genres: Option<Vec<String>>,
    match_all_genres: Option<bool>,
    language: Option<String>,
    status: Option<String>,
    sort: Option<String>,
    limit: Option<u32>,
    offset: Option<u32>,
) -> Result<Value, String> {
    let params = mangadex::SearchParams {
        query: query.unwrap_or_default(),
        origin: origin.unwrap_or_else(|| "all".to_string()),
        genres: genres.unwrap_or_default(),
        match_all_genres: match_all_genres.unwrap_or(false),
        language: language.unwrap_or_else(|| "all".to_string()),
        status: status.unwrap_or_else(|| "all".to_string()),
        sort: sort.unwrap_or_else(|| "popular".to_string()),
        limit: limit.unwrap_or(36),
        offset: offset.unwrap_or(0),
    };
    tauri::async_runtime::spawn_blocking(move || mangadex::search_manga(&params))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn get_manga_chapters(
    manga_id: String,
    title: Option<String>,
    alt_titles: Option<Vec<String>>,
    language: Option<String>,
    order: Option<String>,
    offset: Option<u32>,
    limit: Option<u32>,
) -> Result<Value, String> {
    let t = title.unwrap_or_default();
    let alts = alt_titles.unwrap_or_default();
    let lang = language.unwrap_or_else(|| "en".to_string());
    let ord = order.unwrap_or_else(|| "asc".to_string());
    let off = offset.unwrap_or(0);
    let lim = limit.unwrap_or(100);
    tauri::async_runtime::spawn_blocking(move || {
        reader_sources::get_chapters_smart(&manga_id, &t, &alts, &lang, &ord, off, lim)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn get_chapter_pages(chapter_id: String, data_saver: Option<bool>) -> Result<Value, String> {
    let saver = data_saver.unwrap_or(false);
    let base = app_data_dir();
    tauri::async_runtime::spawn_blocking(move || {
        if let Some(off) = offline::get_offline_pages_meta(&base, &chapter_id) {
            return Ok(off);
        }
        reader_sources::get_chapter_pages_smart(&chapter_id, saver)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn download_chapter(
    manga_id: String,
    manga_title: String,
    manga_cover: Option<String>,
    chapter_id: String,
    chapter_num: String,
    data_saver: Option<bool>,
) -> Result<Value, String> {
    let base = app_data_dir();
    let cov = manga_cover.unwrap_or_default();
    let saver = data_saver.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || {
        offline::download_chapter(&base, &manga_id, &manga_title, &cov, &chapter_id, &chapter_num, saver)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn list_downloads() -> Value {
    offline::list_downloads(&app_data_dir())
}

#[tauri::command]
fn delete_download(chapter_id: String) -> Result<Value, String> {
    offline::delete_download(&app_data_dir(), &chapter_id)
}

#[tauri::command]
async fn check_saved_updates(items: Vec<Value>) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || reader_sources::check_saved_updates(items))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn fetch_print_preorders(filter: Option<String>) -> Result<Value, String> {
    let f = filter.unwrap_or_else(|| "all".to_string());
    tauri::async_runtime::spawn_blocking(move || collector::fetch_print_preorders(&f))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
fn get_collector_offers(
    title: String,
    edition: Option<String>,
    volume: Option<u32>,
    origin: Option<String>,
) -> Value {
    collector::build_collector_offers(
        &title,
        &edition.unwrap_or_else(|| "single".to_string()),
        volume.unwrap_or(1),
        &origin.unwrap_or_else(|| "Manga".to_string()),
    )
}

#[tauri::command]
async fn resolve_physical_editions(
    title: String,
    edition: Option<String>,
    author_hint: Option<String>,
) -> Result<Value, String> {
    let ed = edition.unwrap_or_else(|| "single".to_string());
    let auth = author_hint.unwrap_or_default();
    tauri::async_runtime::spawn_blocking(move || collector::resolve_physical_editions(&title, &ed, &auth))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn fetch_live_store_prices(
    title: String,
    author: Option<String>,
    isbn13: Option<String>,
    edition: Option<String>,
    volume: Option<u32>,
    origin: Option<String>,
    cover_url: Option<String>,
) -> Result<Value, String> {
    let auth = author.unwrap_or_default();
    let isbn = isbn13.unwrap_or_default();
    let ed = edition.unwrap_or_else(|| "single".to_string());
    let vol = volume.unwrap_or(1);
    let orig = origin.unwrap_or_else(|| "Manga".to_string());
    let cov = cover_url.unwrap_or_default();
    tauri::async_runtime::spawn_blocking(move || {
        collector::fetch_live_store_prices(&title, &auth, &isbn, &ed, vol, &orig, &cov)
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
async fn find_nearby_manga_stores(query: String, radius_km: Option<f64>) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || collector::find_nearby_manga_stores(&query, radius_km))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn fetch_upcoming(
    kind: Option<String>,
    origin: Option<String>,
    sort: Option<String>,
    page: Option<u32>,
) -> Result<Value, String> {
    let k = kind.unwrap_or_else(|| "anime".to_string());
    let o = origin.unwrap_or_else(|| "all".to_string());
    let s = sort.unwrap_or_else(|| "popular".to_string());
    let p = page.unwrap_or(1);
    tauri::async_runtime::spawn_blocking(move || collector::fetch_upcoming(&k, &o, &s, p))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
fn open_url(url: String) -> Result<Value, String> {
    let t = url.trim();
    if !(t.starts_with("https://") || t.starts_with("http://")) {
        return Err("Invalid URL".to_string());
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let _ = std::process::Command::new("cmd")
            .args(["/C", "start", "", t])
            .creation_flags(0x08000000)
            .spawn();
    }
    Ok(json!({ "ok": true }))
}

#[tauri::command]
fn window_minimize(window: tauri::Window) { let _ = window.minimize(); }

#[tauri::command]
fn window_toggle_maximize(window: tauri::Window) -> Value {
    if window.is_fullscreen().unwrap_or(false) {
        let _ = window.set_fullscreen(false);
        return json!({ "maximized": false, "fullscreen": false });
    }
    if window.is_maximized().unwrap_or(false) {
        let _ = window.unmaximize();
        json!({ "maximized": false, "fullscreen": false })
    } else {
        let _ = window.maximize();
        json!({ "maximized": true, "fullscreen": false })
    }
}

#[tauri::command]
fn window_toggle_fullscreen(window: tauri::Window) -> Value {
    let next = !window.is_fullscreen().unwrap_or(false);
    if next {
        #[cfg(windows)]
        if let Ok(mut st) = win_state().lock() {
            if !st.is_workarea_max {
                if let Some(rect) = win32_win::get_outer_rect(&window) {
                    st.normal_rect = Some(rect);
                }
            }
            st.is_workarea_max = false;
        }
        let _ = window.set_fullscreen(true);
    } else {
        let _ = window.set_fullscreen(false);
        #[cfg(windows)]
        if let Ok(st) = win_state().lock() {
            if let Some((x, y, w, h)) = st.normal_rect {
                win32_win::set_outer_rect(&window, x, y, w, h);
            }
        }
    }
    json!({ "maximized": next, "fullscreen": next })
}

#[tauri::command]
fn window_close(window: tauri::Window) { let _ = window.close(); }

#[tauri::command]
fn window_start_drag(window: tauri::Window) {
    #[cfg(windows)]
    if let Ok(mut st) = win_state().lock() {
        if st.is_workarea_max {
            st.is_workarea_max = false;
            if let Some((_, _, w, h)) = st.normal_rect {
                win32_win::restore_under_cursor(&window, w, h);
            }
        }
    }
    let _ = window.start_dragging();
}

fn main() {
    if focus_existing_instance_if_running() {
        return;
    }

    let _ = tauri::Builder::default()
        .setup(|app| {
            #[cfg(windows)]
            {
                use tauri::Manager;
                use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Settings4;
                use windows_core::Interface;
                if let Some(win) = app.get_webview_window("main") {
                    let _ = win.with_webview(|wv| unsafe {
                        if let Ok(core) = wv.controller().CoreWebView2() {
                            if let Ok(settings) = core.Settings() {
                                if let Ok(s4) = settings.cast::<ICoreWebView2Settings4>() {
                                    let _ = s4.SetIsGeneralAutofillEnabled(false);
                                    let _ = s4.SetIsPasswordAutosaveEnabled(false);
                                }
                            }
                        }
                    });
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            load_state,
            save_state,
            export_backup,
            get_server_info,
            search_manga,
            get_manga_chapters,
            get_chapter_pages,
            download_chapter,
            list_downloads,
            delete_download,
            check_saved_updates,
            fetch_print_preorders,
            get_collector_offers,
            resolve_physical_editions,
            fetch_live_store_prices,
            find_nearby_manga_stores,
            fetch_upcoming,
            open_url,
            window_minimize,
            window_toggle_maximize,
            window_toggle_fullscreen,
            window_close,
            window_start_drag,
        ])
        .run(tauri::generate_context!());
}
