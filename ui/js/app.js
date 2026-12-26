/* Koma - Warm Editorial Manga & Manhwa Desktop + Mobile App */
(() => {
  const invoke = window.__TAURI__?.core?.invoke || null;
  const isTauri = Boolean(invoke);

  const GENRES = [
    "Action", "Adventure", "Comedy", "Crime", "Drama", "Fantasy",
    "Historical", "Horror", "Isekai", "Martial Arts", "Mecha", "Mystery",
    "Psychological", "Romance", "School Life", "Sci-Fi", "Slice of Life", "Sports",
    "Supernatural", "Thriller", "Tragedy", "Monsters", "Survival", "Time Travel",
    "Reincarnation", "Magic", "Demons", "Samurai", "Music", "Cooking"
  ];

  const DEFAULT_STATE = {
    saved: {},      // mangaId -> manga summary object
    history: [],    // [{ manga, chapterId, chapterNum, pageIdx, totalPages, readAt }]
    readChapters: {}, // chapterId -> true
    physicalShelf: {}, // id -> { id, title, cover, type, ownedVols, edition, estValueEur, wishlist, updatedAt }
    upcomingWatchlist: {}, // anilistKey -> upcoming item summary
    nearbyCity: "Amsterdam",
    nearbyRadiusKm: 10,
    readerMode: "strip", // "strip" | "single" | "double"
    readerDirection: "auto", // "auto" | "rtl" | "ltr"
    uiTheme: "dark",     // "dark" | "oled" | "paper"
    readerTheme: "ink",  // "ink" | "oled" | "paper"
    readerBrightness: 100, // 55..100
    readerZoom: 100,     // strip width zoom 60..220
    pageZoom: 100,       // single/double page zoom 100..320
    dataSaver: false,
    preferredLang: "en",
  };

  let appState = JSON.parse(JSON.stringify(DEFAULT_STATE));
  let serverInfo = null; // { localUrl, lanUrl, ip, port }
  let saveTimer = null;

  // Navigation & Catalog State
  let activeTab = "browse"; // "browse" | "upcoming" | "collect" | "saved" | "history"
  let openManga = null;

  // Collector Shop & Nearby Manga Store State
  let collectTab = "prices"; // "prices" | "stores" | "shelf"
  let collectQuery = "Kagurabachi";
  let collectEdition = "single"; // "single" | "boxset" | "deluxe" | "limited"
  let collectVol = 1;
  let collectPriceAsc = true;
  let collectIncludeShip = true;
  let collectHaulQty = 1; // 1 | 3 | 5 volumes in one order
  let collectOffersData = null;
  let collectOffersLoading = false;
  let collectEditions = [];
  let collectEditionsLoading = false;
  let collectSelectedIsbn = "";
  let collectSelectedEdition = null;
  let nearbyStoresData = null;
  let nearbyStoresLoading = false;

  // Detail Page Tabs & Physical Buy Panel State
  let detailSubTab = "chapters"; // "chapters" | "buy" | "shelf"
  let detailBuyEdition = "single";
  let detailBuyVol = 1;
  let detailBuyAsc = true;
  let detailBuyOffers = null;
  let detailBuyLoading = false;
  let detailEditions = [];
  let detailEditionsLoading = false;
  let detailSelectedEdition = null;

  // Upcoming Releases (AniList Anime & Manga/Manhwa/Manhua + Print Pre-Orders) State
  let upKind = "anime"; // "anime" | "airing" | "manga" | "new_manga" | "preorders" | "watchlist"
  let upOrigin = "all"; // "all" | "manga" | "manhwa" | "manhua"
  let upSort = "popular";
  let upPage = 1;
  let upLoading = false;
  let upError = "";
  let upData = { total: 0, hasNext: false, items: [] };
  let preorderFilter = "all"; // "all" | "deluxe" | "boxset"
  let preorderData = { count: 0, items: [] };
  let preorderLoading = false;

  // Saved Library Sub-tabs (Library | Updates | Offline Downloads)
  let savedSubTab = "library"; // "library" | "updates" | "offline"
  let savedUpdates = [];
  let savedUpdatesLoading = false;
  let offlineDownloads = [];
  let offlineTotalBytes = 0;
  let offlineMap = {}; // chapterId -> meta
  const downloadingChapters = new Set();
  let filters = {
    query: "",
    origin: "all",
    genres: [],
    matchAllGenres: false,
    language: "all",
    status: "all",
    sort: "popular",
    offset: 0,
    limit: 36,
  };
  let genrePopoverOpen = false;
  let catalogLoading = false;
  let catalogError = "";
  let catalogData = { total: 0, items: [] };
  let heroCovers = [];

  // Manga Detail State
  let detailChapters = [];
  let detailChaptersTotal = 0;
  let detailChapterSource = "MangaDex";
  let detailLoading = false;
  let detailLang = "en";
  let detailOrder = "asc";
  let detailSearch = "";
  let detailHideDups = true;

  // Reader State
  let reader = {
    open: false,
    manga: null,
    chapters: [],
    chapterIdx: 0,
    chapter: null,
    pages: [],
    loading: false,
    error: "",
    pageIdx: 0,
    hudHidden: false,
  };

  // Browser-style Back / Forward history
  const navHist = [];
  let navIdx = -1;
  let navRestoring = false;

  // Search debounce + Spotlight state
  let searchDebounce = null;
  let cmdkOpen = false;
  let cmdkResults = [];
  let cmdkIdx = 0;
  let cmdkTimer = null;

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[c]));
  }

  function applyUiTheme() {
    const t = appState.uiTheme || "dark";
    document.documentElement.dataset.theme = t;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute("content", t === "paper" ? "#f8f7f2" : t === "oled" ? "#080808" : "#111110");
    }
  }

  function showToast(msg) {
    const el = document.getElementById("toast");
    if (!el) return;
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => el.classList.remove("show"), 2400);
  }

  function proxiedImg(url) {
    if (!url) return "";
    const base = isTauri ? (serverInfo?.localUrl || "") : "";
    if (url.startsWith("offline://")) {
      const rest = url.slice("offline://".length);
      return `${base}/offline/${rest}`;
    }
    if (!base && isTauri) return url;
    return `${base}/img?url=${encodeURIComponent(url)}`;
  }

  function formatBytes(b) {
    const n = Number(b) || 0;
    if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
    return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  }

  function isReaderRtl() {
    const dir = appState.readerDirection || "auto";
    if (dir === "rtl") return true;
    if (dir === "ltr") return false;
    return (reader.manga?.type || "Manga") === "Manga";
  }

  function formatFollows(n) {
    const v = Number(n) || 0;
    if (!v) return "";
    return `${v.toLocaleString("en-US")} lists`;
  }

  /* ==================== PERSISTENCE (DESKTOP TAURI + MOBILE LAN API) ==================== */
  function persistState() {
    try { localStorage.setItem("koma_state_v1", JSON.stringify(appState)); } catch (_) {}
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      if (invoke) {
        try { await invoke("save_state", { state: appState }); } catch (_) {}
      } else {
        try {
          await fetch("/api/state", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(appState),
          });
        } catch (_) {}
      }
    }, 240);
  }

  async function hydrateState() {
    let loaded = null;
    if (invoke) {
      try {
        const res = await invoke("load_state");
        if (res && res.state) loaded = res.state;
        if (res && res.server) serverInfo = res.server;
      } catch (_) {}
    } else {
      try {
        const r = await fetch("/api/state");
        if (r.ok) {
          const j = await r.json();
          if (j && Object.keys(j).length) loaded = j;
        }
      } catch (_) {}
    }
    if (!loaded) {
      try {
        const raw = localStorage.getItem("koma_state_v1");
        if (raw) loaded = JSON.parse(raw);
      } catch (_) {}
    }
    if (loaded && typeof loaded === "object") {
      appState = Object.assign(JSON.parse(JSON.stringify(DEFAULT_STATE)), loaded);
      appState.saved = appState.saved || {};
      appState.history = Array.isArray(appState.history) ? appState.history : [];
      appState.readChapters = appState.readChapters || {};
      appState.physicalShelf = appState.physicalShelf || {};
      appState.upcomingWatchlist = appState.upcomingWatchlist || {};
    }
    if (serverInfo && serverInfo.lanUrl) {
      const fh = document.getElementById("footer-server-hint");
      if (fh) fh.textContent = `Phone LAN Sync active: ${serverInfo.lanUrl}`;
    }
    updateNavCounts();
    applyUiTheme();
    refreshOfflineDownloads();
    silentLoadNearbyMangaStores();
  }

  async function apiListDownloads() {
    if (invoke) return await invoke("list_downloads");
    return await (await fetch("/api/downloads")).json();
  }

  async function apiDownloadChapter(manga, ch) {
    if (invoke) {
      return await invoke("download_chapter", {
        mangaId: manga.id,
        mangaTitle: manga.title,
        mangaCover: manga.coverThumb || manga.coverLarge || "",
        chapterId: ch.id,
        chapterNum: String(ch.chapter || "1"),
        dataSaver: Boolean(appState.dataSaver),
      });
    }
    const r = await fetch("/api/downloads/add", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mangaId: manga.id,
        mangaTitle: manga.title,
        mangaCover: manga.coverThumb || manga.coverLarge || "",
        chapterId: ch.id,
        chapterNum: String(ch.chapter || "1"),
        dataSaver: Boolean(appState.dataSaver),
      }),
    });
    return await r.json();
  }

  async function apiDeleteDownload(chapterId) {
    if (invoke) return await invoke("delete_download", { chapterId });
    const r = await fetch("/api/downloads/delete", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chapterId }),
    });
    return await r.json();
  }

  async function apiCheckSavedUpdates(items) {
    if (invoke) return await invoke("check_saved_updates", { items });
    const r = await fetch("/api/saved/updates", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ items }),
    });
    return await r.json();
  }

  async function apiFetchPrintPreorders(filter = "all") {
    if (invoke) return await invoke("fetch_print_preorders", { filter });
    return await (await fetch(`/api/upcoming/preorders?filter=${encodeURIComponent(filter)}`)).json();
  }

  async function refreshOfflineDownloads() {
    try {
      const res = await apiListDownloads();
      if (res && res.ok) {
        offlineDownloads = res.items || [];
        offlineTotalBytes = res.totalBytes || 0;
        offlineMap = {};
        for (const it of offlineDownloads) {
          if (it.chapterId) offlineMap[it.chapterId] = it;
        }
        if (openManga || activeTab === "saved") renderMain();
      }
    } catch (_) {}
  }

  async function triggerDownloadChapter(manga, ch, silent = false) {
    if (!manga || !ch || downloadingChapters.has(ch.id)) return;
    if (offlineMap[ch.id]) {
      if (!silent) showToast(`Ch. ${ch.chapter} is already saved offline`);
      return;
    }
    downloadingChapters.add(ch.id);
    renderMain();
    try {
      const res = await apiDownloadChapter(manga, ch);
      if (res && res.ok) {
        await refreshOfflineDownloads();
        if (!silent) showToast(`Saved Ch. ${ch.chapter} offline (${res.item?.pageCount || 0} pages)`);
      } else if (!silent) {
        showToast((res && res.error) || `Could not download Ch. ${ch.chapter}`);
      }
    } catch (_) {
      if (!silent) showToast(`Failed to download Ch. ${ch.chapter}`);
    } finally {
      downloadingChapters.delete(ch.id);
      renderMain();
    }
  }

  async function triggerDownloadGroup(manga, chapters) {
    const todo = (chapters || []).filter((c) => !offlineMap[c.id] && !downloadingChapters.has(c.id));
    if (!todo.length) {
      showToast("All chapters in this group are already saved offline");
      return;
    }
    showToast(`Downloading ${todo.length} chapter${todo.length === 1 ? "" : "s"} offline...`);
    let done = 0;
    for (const ch of todo) {
      await triggerDownloadChapter(manga, ch, true);
      done++;
    }
    showToast(`Downloaded ${done} chapter${done === 1 ? "" : "s"} for offline reading`);
  }

  async function runSavedUpdatesCheck() {
    const items = Object.values(appState.saved || {});
    if (!items.length) {
      savedUpdates = [];
      renderMain();
      return;
    }
    savedUpdatesLoading = true;
    renderMain();
    try {
      const res = await apiCheckSavedUpdates(items);
      if (res && res.ok) {
        savedUpdates = (res.updates || []).map((u) => {
          const hist = getHistoryForManga(u.mangaId);
          const latestNum = parseFloat(u.latestChapter?.chapter || "0") || 0;
          const readNum = hist ? (parseFloat(hist.chapterNum || "0") || 0) : -1;
          const isRead = Boolean(appState.readChapters && appState.readChapters[u.latestChapter?.id]);
          return {
            ...u,
            lastReadNum: hist ? hist.chapterNum : "",
            isNew: !isRead && latestNum > readNum,
          };
        }).sort((a, b) => Number(b.isNew) - Number(a.isNew));
      }
    } catch (_) {
      showToast("Could not check saved updates right now");
    } finally {
      savedUpdatesLoading = false;
      renderMain();
    }
  }

  async function loadPrintPreorders() {
    preorderLoading = true;
    renderMain();
    try {
      const res = await apiFetchPrintPreorders(preorderFilter);
      if (res && res.ok) preorderData = res;
    } catch (_) {
      preorderData = { count: 0, items: [] };
    } finally {
      preorderLoading = false;
      renderMain();
    }
  }

  async function apiGetCollectorOffers(title, edition = "single", volume = 1, origin = "Manga") {
    if (invoke) {
      return await invoke("get_collector_offers", { title, edition, volume: Number(volume) || 1, origin });
    }
    const qs = new URLSearchParams({ title, edition, vol: String(volume || 1), origin });
    return await (await fetch(`/api/collector/offers?${qs.toString()}`)).json();
  }

  async function apiResolvePhysicalEditions(title, edition = "single", authorHint = "") {
    if (invoke) {
      return await invoke("resolve_physical_editions", {
        title,
        edition,
        authorHint: authorHint || "",
      });
    }
    const qs = new URLSearchParams({ title, edition, author: authorHint || "" });
    return await (await fetch(`/api/collector/editions?${qs.toString()}`)).json();
  }

  async function apiFetchLiveStorePrices({ title, author = "", isbn13 = "", edition = "single", volume = 1, origin = "Manga", coverUrl = "" }) {
    if (invoke) {
      return await invoke("fetch_live_store_prices", {
        title,
        author,
        isbn13,
        edition,
        volume: Number(volume) || 1,
        origin,
        coverUrl,
      });
    }
    const qs = new URLSearchParams({
      title,
      author,
      isbn13,
      edition,
      vol: String(volume || 1),
      origin,
      cover: coverUrl,
    });
    return await (await fetch(`/api/collector/live-prices?${qs.toString()}`)).json();
  }

  async function apiFindNearbyMangaStores(query, radiusKm = 10) {
    if (invoke) {
      return await invoke("find_nearby_manga_stores", { query, radiusKm: Number(radiusKm) || 10 });
    }
    const qs = new URLSearchParams({ q: query, radius: String(radiusKm || 10) });
    return await (await fetch(`/api/collector/stores?${qs.toString()}`)).json();
  }

  async function apiFetchUpcoming(kind = "anime", origin = "all", sort = "popular", page = 1) {
    if (invoke) {
      return await invoke("fetch_upcoming", { kind, origin, sort, page: Number(page) || 1 });
    }
    const qs = new URLSearchParams({ kind, origin, sort, page: String(page || 1) });
    return await (await fetch(`/api/upcoming?${qs.toString()}`)).json();
  }

  async function silentLoadNearbyMangaStores() {
    if (nearbyStoresLoading || nearbyStoresData) return;
    try {
      const res = await apiFindNearbyMangaStores(appState.nearbyCity || "Amsterdam", appState.nearbyRadiusKm || 10);
      if (res && res.ok) {
        nearbyStoresData = res;
        if (openManga || activeTab === "collect") renderMain();
      }
    } catch (_) {}
  }

  async function loadNearbyMangaStores(city, radiusKm) {
    appState.nearbyCity = city || "Amsterdam";
    appState.nearbyRadiusKm = Number(radiusKm) || 10;
    persistState();
    nearbyStoresLoading = true;
    renderMain();
    try {
      const res = await apiFindNearbyMangaStores(appState.nearbyCity, appState.nearbyRadiusKm);
      if (res && res.ok) nearbyStoresData = res;
      else showToast((res && res.error) || "Could not locate nearby manga stores");
    } catch (_) {
      showToast("Could not search nearby stores right now");
    } finally {
      nearbyStoresLoading = false;
      renderMain();
    }
  }

  function pickDefaultEdition(editions, wantEdition, wantVol) {
    if (!Array.isArray(editions) || !editions.length) return null;
    if (wantEdition === "single") {
      const exactVol = editions.find((e) => Number(e.volume) === Number(wantVol));
      return exactVol || editions[0];
    }
    return editions.find((e) => e.editionTag === wantEdition) || null;
  }

  const editionsCache = new Map();
  const offersCache = new Map();
  let collectReqSeq = 0;
  let detailReqSeq = 0;

  async function loadCollectorOffersForStandalone(selectedEd = null) {
    const q = collectQuery.trim();
    if (!q) return;
    const seq = ++collectReqSeq;
    const edCacheKey = `${q.toLowerCase()}::${collectEdition}`;

    if (!selectedEd) {
      collectEditionsLoading = true;
      collectOffersLoading = true;
      collectEditions = [];
      collectSelectedEdition = null;
      collectSelectedIsbn = "";
      collectOffersData = null;
      renderMain();
      if (editionsCache.has(edCacheKey)) {
        collectEditions = editionsCache.get(edCacheKey);
        collectSelectedEdition = pickDefaultEdition(collectEditions, collectEdition, collectVol);
        collectEditionsLoading = false;
      } else {
        try {
          const edRes = await apiResolvePhysicalEditions(q, collectEdition, "");
          if (seq !== collectReqSeq) return;
          collectEditions = (edRes && edRes.ok && Array.isArray(edRes.editions)) ? edRes.editions : [];
          editionsCache.set(edCacheKey, collectEditions);
          collectSelectedEdition = pickDefaultEdition(collectEditions, collectEdition, collectVol);
        } catch (_) {
          collectEditions = [];
        } finally {
          collectEditionsLoading = false;
        }
      }
    } else {
      collectSelectedEdition = selectedEd;
      collectOffersLoading = true;
      collectOffersData = null;
      renderMain();
    }

    if (seq !== collectReqSeq) return;
    const ed = collectSelectedEdition;
    collectSelectedIsbn = ed ? (ed.isbn13 || "") : "";
    const priceCacheKey = `${(ed ? ed.title : q).toLowerCase()}::${collectEdition}::${collectSelectedIsbn || collectVol}`;
    if (offersCache.has(priceCacheKey)) {
      collectOffersData = offersCache.get(priceCacheKey);
      collectOffersLoading = false;
      renderMain();
      return;
    }
    renderMain();

    try {
      const res = await apiFetchLiveStorePrices({
        title: ed ? ed.title : q,
        author: ed ? (ed.author || "") : "",
        isbn13: ed ? (ed.isbn13 || "") : "",
        edition: collectEdition,
        volume: (ed && ed.volume) ? ed.volume : collectVol,
        origin: "Manga",
        coverUrl: ed ? (ed.coverUrl || "") : "",
      });
      if (seq !== collectReqSeq) return;
      collectOffersData = res;
      if (res && res.ok) offersCache.set(priceCacheKey, res);
    } catch (_) {
      if (seq !== collectReqSeq) return;
      collectOffersData = await apiGetCollectorOffers(q, collectEdition, collectVol, "Manga").catch(() => null);
    } finally {
      if (seq === collectReqSeq) {
        collectOffersLoading = false;
        renderMain();
      }
    }
  }

  async function loadDetailBuyOffers(selectedEd = null) {
    if (!openManga) return;
    const m = openManga;
    const seq = ++detailReqSeq;
    const edCacheKey = `${m.title.toLowerCase()}::${detailBuyEdition}`;

    if (!selectedEd) {
      detailEditionsLoading = true;
      detailBuyLoading = true;
      detailEditions = [];
      detailSelectedEdition = null;
      detailBuyOffers = null;
      renderMain();
      if (editionsCache.has(edCacheKey)) {
        detailEditions = editionsCache.get(edCacheKey);
        detailSelectedEdition = pickDefaultEdition(detailEditions, detailBuyEdition, detailBuyVol);
        detailEditionsLoading = false;
      } else {
        try {
          const edRes = await apiResolvePhysicalEditions(m.title, detailBuyEdition, m.author || "");
          if (seq !== detailReqSeq || !openManga || openManga.id !== m.id) return;
          detailEditions = (edRes && edRes.ok && Array.isArray(edRes.editions)) ? edRes.editions : [];
          editionsCache.set(edCacheKey, detailEditions);
          detailSelectedEdition = pickDefaultEdition(detailEditions, detailBuyEdition, detailBuyVol);
        } catch (_) {
          detailEditions = [];
        } finally {
          detailEditionsLoading = false;
        }
      }
    } else {
      detailSelectedEdition = selectedEd;
      detailBuyLoading = true;
      detailBuyOffers = null;
      renderMain();
    }

    if (seq !== detailReqSeq || !openManga || openManga.id !== m.id) return;
    const ed = detailSelectedEdition;
    const priceCacheKey = `${(ed ? ed.title : m.title).toLowerCase()}::${detailBuyEdition}::${ed ? (ed.isbn13 || "") : detailBuyVol}`;
    if (offersCache.has(priceCacheKey)) {
      detailBuyOffers = offersCache.get(priceCacheKey);
      detailBuyLoading = false;
      renderMain();
      return;
    }
    renderMain();

    try {
      const res = await apiFetchLiveStorePrices({
        title: ed ? ed.title : m.title,
        author: (ed && ed.author) ? ed.author : (m.author || ""),
        isbn13: ed ? (ed.isbn13 || "") : "",
        edition: detailBuyEdition,
        volume: (ed && ed.volume) ? ed.volume : detailBuyVol,
        origin: m.type || "Manga",
        coverUrl: (ed && ed.coverUrl) ? ed.coverUrl : (m.coverThumb || m.coverLarge || ""),
      });
      if (seq !== detailReqSeq || !openManga || openManga.id !== m.id) return;
      detailBuyOffers = res;
      if (res && res.ok) offersCache.set(priceCacheKey, res);
    } catch (_) {
      if (seq !== detailReqSeq) return;
      detailBuyOffers = await apiGetCollectorOffers(m.title, detailBuyEdition, detailBuyVol, m.type || "Manga").catch(() => null);
    } finally {
      if (seq === detailReqSeq) {
        detailBuyLoading = false;
        renderMain();
      }
    }
  }

  async function loadUpcomingFeed(resetPage = false) {
    if (resetPage) upPage = 1;
    if (upKind === "watchlist") { renderMain(); return; }
    if (upKind === "preorders") { await loadPrintPreorders(); return; }
    upLoading = true;
    upError = "";
    renderMain();
    try {
      const res = await apiFetchUpcoming(upKind, upOrigin, upSort, upPage);
      if (res && res.ok) upData = res;
      else upError = (res && res.error) || "Could not load upcoming releases.";
    } catch (e) {
      upError = String(e || "Network error contacting AniList.");
    } finally {
      upLoading = false;
      renderMain();
    }
  }

  function normalizeShelfItem(it) {
    if (!it) return null;
    let list = Array.isArray(it.ownedList)
      ? Array.from(new Set(it.ownedList.map((n) => Math.max(1, Number(n) || 1)))).sort((a, b) => a - b)
      : [];
    if (!list.length && (it.ownedVols || 0) > 0) {
      list = Array.from({ length: Number(it.ownedVols) }, (_, i) => i + 1);
    }
    const maxOwned = list.length ? list[list.length - 1] : 0;
    const totalVols = Math.max(Number(it.totalVols) || 12, maxOwned + 2);
    const perVol = it.edition === "Deluxe" ? 42 : (it.edition === "Box Set" ? 135 : (it.edition === "Limited" ? 34 : 13));
    const missing = [];
    for (let v = 1; v <= totalVols; v++) {
      if (!list.includes(v)) missing.push(v);
    }
    return {
      ...it,
      ownedList: list,
      ownedVols: list.length,
      totalVols,
      missingList: missing,
      perVolEur: perVol,
      estValueEur: Math.round(list.length * perVol),
      estToFinishEur: Math.round(missing.length * perVol),
    };
  }

  function updateShelfItem(manga, deltaVols, editionOverride = null) {
    if (!manga || !manga.id) return;
    appState.physicalShelf = appState.physicalShelf || {};
    const cur = normalizeShelfItem(appState.physicalShelf[manga.id] || {
      id: manga.id,
      title: manga.title,
      cover: manga.coverThumb || manga.coverLarge || "",
      type: manga.type || "Manga",
      ownedVols: 0,
      ownedList: [],
      totalVols: 12,
      edition: editionOverride || "Paperback",
      wishlist: false,
    });
    if (editionOverride) cur.edition = editionOverride;
    if (deltaVols > 0) {
      let nextV = 1;
      while (cur.ownedList.includes(nextV)) nextV++;
      cur.ownedList.push(nextV);
      cur.ownedList.sort((a, b) => a - b);
      cur.wishlist = false;
    } else if (deltaVols < 0 && cur.ownedList.length > 0) {
      cur.ownedList.pop();
    }
    const norm = normalizeShelfItem(cur);
    norm.updatedAt = Date.now();
    if (norm.ownedVols === 0 && !norm.wishlist) delete appState.physicalShelf[manga.id];
    else appState.physicalShelf[manga.id] = norm;
    persistState();
    updateNavCounts();
    renderMain();
  }

  function toggleShelfVolume(manga, volNum) {
    if (!manga || !manga.id) return;
    const v = Math.max(1, Number(volNum) || 1);
    appState.physicalShelf = appState.physicalShelf || {};
    const cur = normalizeShelfItem(appState.physicalShelf[manga.id] || {
      id: manga.id,
      title: manga.title,
      cover: manga.coverThumb || manga.coverLarge || "",
      type: manga.type || "Manga",
      ownedVols: 0,
      ownedList: [],
      totalVols: Math.max(12, v + 2),
      edition: "Paperback",
      wishlist: false,
    });
    if (cur.ownedList.includes(v)) {
      cur.ownedList = cur.ownedList.filter((x) => x !== v);
    } else {
      cur.ownedList.push(v);
      cur.ownedList.sort((a, b) => a - b);
      cur.wishlist = false;
    }
    const norm = normalizeShelfItem(cur);
    norm.updatedAt = Date.now();
    if (norm.ownedVols === 0 && !norm.wishlist) delete appState.physicalShelf[manga.id];
    else appState.physicalShelf[manga.id] = norm;
    persistState();
    updateNavCounts();
    renderMain();
  }

  function setShelfTotalVols(manga, total) {
    if (!manga || !manga.id) return;
    const t = Math.max(1, Math.min(150, Number(total) || 12));
    appState.physicalShelf = appState.physicalShelf || {};
    const cur = normalizeShelfItem(appState.physicalShelf[manga.id] || {
      id: manga.id,
      title: manga.title,
      cover: manga.coverThumb || manga.coverLarge || "",
      type: manga.type || "Manga",
      ownedVols: 0,
      ownedList: [],
      totalVols: t,
      edition: "Paperback",
      wishlist: false,
    });
    cur.totalVols = t;
    const norm = normalizeShelfItem(cur);
    norm.updatedAt = Date.now();
    appState.physicalShelf[manga.id] = norm;
    persistState();
    renderMain();
  }

  function openCollectorForVolume(title, edition = "single", vol = 1, preEdObj = null) {
    openManga = null;
    activeTab = "collect";
    collectTab = "prices";
    collectQuery = title;
    collectEdition = edition || "single";
    collectVol = Math.max(1, Number(vol) || 1);
    updateNavActive();
    pushNav();
    loadCollectorOffersForStandalone(preEdObj || null);
  }

  function togglePhysicalWishlist(manga) {
    if (!manga || !manga.id) return;
    appState.physicalShelf = appState.physicalShelf || {};
    const cur = appState.physicalShelf[manga.id] || {
      id: manga.id,
      title: manga.title,
      cover: manga.coverThumb || manga.coverLarge || "",
      type: manga.type || "Manga",
      ownedVols: 0,
      edition: "Paperback",
      wishlist: false,
    };
    cur.wishlist = !cur.wishlist;
    cur.updatedAt = Date.now();
    if (cur.ownedVols === 0 && !cur.wishlist) delete appState.physicalShelf[manga.id];
    else appState.physicalShelf[manga.id] = cur;
    persistState();
    updateNavCounts();
    renderMain();
    showToast(cur.wishlist ? `Added "${manga.title}" to Physical Wishlist` : `Removed from Physical Wishlist`);
  }

  function toggleUpcomingWatch(item) {
    if (!item || !item.id) return;
    appState.upcomingWatchlist = appState.upcomingWatchlist || {};
    if (appState.upcomingWatchlist[item.id]) {
      delete appState.upcomingWatchlist[item.id];
      showToast(`Removed "${item.title}" from Watchlist`);
    } else {
      appState.upcomingWatchlist[item.id] = { ...item, addedAt: Date.now() };
      showToast(`Added "${item.title}" to Upcoming Watchlist`);
    }
    persistState();
    renderMain();
  }

  function openCollectorForTitle(title, edition = "single") {
    openManga = null;
    activeTab = "collect";
    collectTab = "prices";
    collectQuery = title;
    collectEdition = edition;
    collectVol = 1;
    updateNavActive();
    pushNav();
    loadCollectorOffersForStandalone();
  }

  /* ==================== API BRIDGE (TAURI COMMANDS OR MOBILE HTTP) ==================== */
  async function apiSearchManga(params) {
    if (invoke) {
      return await invoke("search_manga", {
        query: params.query || "",
        origin: params.origin || "all",
        genres: params.genres || [],
        matchAllGenres: Boolean(params.matchAllGenres),
        language: params.language || "all",
        status: params.status || "all",
        sort: params.sort || "popular",
        limit: params.limit || 36,
        offset: params.offset || 0,
      });
    }
    const qs = new URLSearchParams({
      q: params.query || "",
      origin: params.origin || "all",
      genres: (params.genres || []).join(","),
      matchAll: params.matchAllGenres ? "1" : "0",
      lang: params.language || "all",
      status: params.status || "all",
      sort: params.sort || "popular",
      limit: String(params.limit || 36),
      offset: String(params.offset || 0),
    });
    const r = await fetch(`/api/manga/search?${qs.toString()}`);
    return await r.json();
  }

  async function apiGetChapters(mangaId, lang, order, offset = 0, limit = 100, title = "", altTitles = []) {
    if (invoke) {
      return await invoke("get_manga_chapters", {
        mangaId,
        title: title || "",
        altTitles: Array.isArray(altTitles) ? altTitles : [],
        language: lang || "en",
        order: order || "asc",
        offset,
        limit,
      });
    }
    const qs = new URLSearchParams({
      id: mangaId,
      title: title || "",
      alts: (Array.isArray(altTitles) ? altTitles : []).join("||"),
      lang: lang || "en",
      order: order || "asc",
      offset: String(offset),
      limit: String(limit),
    });
    const r = await fetch(`/api/manga/chapters?${qs.toString()}`);
    return await r.json();
  }

  async function apiGetPages(chapterId, dataSaver) {
    if (invoke) {
      return await invoke("get_chapter_pages", { chapterId, dataSaver: Boolean(dataSaver) });
    }
    const r = await fetch(`/api/manga/pages?id=${encodeURIComponent(chapterId)}&saver=${dataSaver ? "1" : "0"}`);
    return await r.json();
  }

  async function openExternal(url) {
    if (!url) return;
    if (invoke) {
      try { await invoke("open_url", { url }); return; } catch (_) {}
    }
    window.open(url, "_blank", "noopener,noreferrer");
  }

  /* ==================== NAVIGATION HISTORY (MOUSE BACK/FORWARD + ALT+LEFT/RIGHT) ==================== */
  function snapshotNow() {
    return {
      tab: activeTab,
      manga: openManga ? { ...openManga } : null,
      readerOpen: reader.open,
    };
  }
  function updateHistButtons() {
    const b = document.getElementById("btn-nav-back");
    const f = document.getElementById("btn-nav-fwd");
    if (b) b.disabled = navIdx <= 0;
    if (f) f.disabled = navIdx < 0 || navIdx >= navHist.length - 1;
  }
  function pushNav() {
    if (navRestoring) return;
    const snap = snapshotNow();
    const cur = navHist[navIdx];
    if (cur && cur.tab === snap.tab && (cur.manga?.id || null) === (snap.manga?.id || null) && cur.readerOpen === snap.readerOpen) {
      return;
    }
    navHist.splice(navIdx + 1);
    navHist.push(snap);
    if (navHist.length > 50) navHist.shift();
    navIdx = navHist.length - 1;
    try {
      if (navHist.length === 1) window.history.replaceState({ inkIdx: navIdx }, "");
      else window.history.pushState({ inkIdx: navIdx }, "");
    } catch (_) {}
    updateHistButtons();
  }
  function applyNavIdx(target) {
    if (target < 0 || target >= navHist.length) return;
    navIdx = target;
    navRestoring = true;
    const snap = navHist[navIdx];
    if (reader.open && !snap.readerOpen) closeReader(true);
    activeTab = snap.tab || "browse";
    openManga = snap.manga || null;
    updateNavActive();
    if (openManga) {
      loadDetailChapters(openManga);
    } else {
      renderMain();
    }
    updateHistButtons();
    setTimeout(() => { navRestoring = false; }, 35);
  }
  function navGo(delta) {
    const next = navIdx + delta;
    if (next < 0 || next >= navHist.length) return;
    applyNavIdx(next);
    try { window.history.replaceState({ inkIdx: navIdx }, ""); } catch (_) {}
  }
  window.addEventListener("popstate", (e) => {
    const idx = e.state && typeof e.state.inkIdx === "number" ? e.state.inkIdx : -1;
    if (idx >= 0 && idx < navHist.length && idx !== navIdx) {
      applyNavIdx(idx);
    }
  });

  /* ==================== SAVED & HISTORY HELPERS ==================== */
  function isSaved(id) { return Boolean(appState.saved && appState.saved[id]); }
  function toggleSave(manga) {
    if (!manga || !manga.id) return;
    appState.saved = appState.saved || {};
    if (appState.saved[manga.id]) {
      delete appState.saved[manga.id];
      showToast(`Removed "${manga.title}" from Saved`);
    } else {
      appState.saved[manga.id] = {
        id: manga.id,
        title: manga.title,
        altTitles: manga.altTitles || [],
        type: manga.type,
        status: manga.status,
        year: manga.year,
        author: manga.author,
        artist: manga.artist,
        description: manga.description,
        genres: manga.genres,
        coverThumb: manga.coverThumb,
        coverLarge: manga.coverLarge,
        follows: manga.follows,
        rating: manga.rating,
        availableLanguages: manga.availableLanguages,
        savedAt: Date.now(),
      };
      showToast(`Saved "${manga.title}"`);
    }
    persistState();
    updateNavCounts();
    renderMain();
  }

  function recordHistory(manga, chapter, pageIdx, totalPages) {
    if (!manga || !manga.id || !chapter) return;
    appState.readChapters = appState.readChapters || {};
    appState.readChapters[chapter.id] = true;
    const entry = {
      manga: {
        id: manga.id,
        title: manga.title,
        altTitles: manga.altTitles || [],
        type: manga.type,
        status: manga.status,
        year: manga.year,
        author: manga.author,
        description: manga.description,
        genres: manga.genres,
        coverThumb: manga.coverThumb,
        coverLarge: manga.coverLarge,
        follows: manga.follows,
        rating: manga.rating,
        availableLanguages: manga.availableLanguages,
      },
      chapterId: chapter.id,
      chapterNum: chapter.chapter || "1",
      chapterTitle: chapter.title || "",
      pageIdx: Math.max(0, pageIdx || 0),
      totalPages: totalPages || chapter.pages || 0,
      readAt: Date.now(),
    };
    appState.history = (appState.history || []).filter((h) => h.manga && h.manga.id !== manga.id);
    appState.history.unshift(entry);
    if (appState.history.length > 100) appState.history = appState.history.slice(0, 100);
    persistState();
    updateNavCounts();
  }

  function getHistoryForManga(mangaId) {
    return (appState.history || []).find((h) => h.manga && h.manga.id === mangaId) || null;
  }

  function updateNavCounts() {
    const sc = Object.keys(appState.saved || {}).length;
    const hc = (appState.history || []).length;
    const shc = Object.values(appState.physicalShelf || {}).reduce((s, x) => s + (x.ownedVols || 0), 0);
    const sEl = document.getElementById("cnt-saved");
    const hEl = document.getElementById("cnt-history");
    const shEl = document.getElementById("cnt-shelf");
    if (sEl) { sEl.textContent = String(sc); sEl.classList.toggle("hidden", sc === 0); }
    if (hEl) { hEl.textContent = String(hc); hEl.classList.toggle("hidden", hc === 0); }
    if (shEl) { shEl.textContent = String(shc); shEl.classList.toggle("hidden", shc === 0); }
  }

  function updateNavActive() {
    document.querySelectorAll(".nav-link[data-tab]").forEach((b) => {
      b.classList.toggle("current", !openManga && b.dataset.tab === activeTab);
    });
  }

  /* ==================== CATALOG FETCHING ==================== */
  async function loadCatalog(resetOffset = false) {
    if (resetOffset) filters.offset = 0;
    catalogLoading = true;
    catalogError = "";
    renderMain();
    try {
      const res = await apiSearchManga(filters);
      if (res && res.ok) {
        catalogData = { total: res.total || 0, items: res.items || [] };
        if (!heroCovers.length && catalogData.items.length) {
          heroCovers = catalogData.items
            .map((x) => x.coverThumb || x.coverLarge)
            .filter(Boolean)
            .slice(0, 15);
        }
      } else {
        catalogError = (res && res.error) || "Could not load catalog from MangaDex.";
      }
    } catch (e) {
      catalogError = String(e || "Network error contacting MangaDex.");
    } finally {
      catalogLoading = false;
      renderMain();
    }
  }

  async function openMangaDetail(manga) {
    if (!manga || !manga.id) return;
    openManga = manga;
    genrePopoverOpen = false;
    detailSubTab = "chapters";
    const langs = manga.availableLanguages || [];
    detailLang = langs.includes(appState.preferredLang || "en")
      ? (appState.preferredLang || "en")
      : (langs.includes("en") ? "en" : (langs[0] || "all"));
    detailSearch = "";
    detailBuyEdition = "single";
    detailBuyVol = 1;
    detailBuyOffers = null;
    detailEditions = [];
    detailSelectedEdition = null;
    updateNavActive();
    pushNav();
    loadDetailBuyOffers();
    await loadDetailChapters(manga);
    const homeEl = document.getElementById("home");
    if (homeEl) homeEl.scrollTo({ top: 0, behavior: "instant" });
    else window.scrollTo({ top: 0, behavior: "instant" });
  }

  async function loadDetailChapters(manga) {
    detailLoading = true;
    detailChapters = [];
    detailChapterSource = "";
    renderMain();
    try {
      const res = await apiGetChapters(
        manga.id,
        detailLang,
        detailOrder,
        0,
        100,
        manga.title || "",
        manga.altTitles || []
      );
      if (res && res.ok) {
        // Strictly in-app readable chapters only (never external redirects)
        detailChapters = (res.chapters || []).filter((c) => Number(c.pages) > 0 && !c.externalUrl);
        detailChaptersTotal = res.total || detailChapters.length;
        detailChapterSource = res.source || "MangaDex";
      }
    } catch (_) {
      detailChapters = [];
    } finally {
      detailLoading = false;
      renderMain();
    }
  }

  /* ==================== DARK CHAPTER READER (#191918) ==================== */
  const readerPrefetchImages = new Map(); // proxiedSrc -> Image (bounded cache)
  const chapterPagesCache = new Map();    // `${chapterId}:${saver}` -> string[] (bounded cache)
  const chapterPrefetchInFlight = new Set();

  function chapterCacheKey(chapterId, dataSaver) {
    return `${chapterId}:${dataSaver ? "1" : "0"}`;
  }

  function cacheChapterPages(chapterId, dataSaver, pages) {
    if (!chapterId || !Array.isArray(pages) || !pages.length) return;
    const key = chapterCacheKey(chapterId, dataSaver);
    if (chapterPagesCache.has(key)) chapterPagesCache.delete(key);
    chapterPagesCache.set(key, pages);
    while (chapterPagesCache.size > 6) {
      const oldest = chapterPagesCache.keys().next().value;
      chapterPagesCache.delete(oldest);
    }
  }

  function prefetchImageUrl(rawUrl) {
    const src = proxiedImg(rawUrl);
    if (!src) return;
    if (readerPrefetchImages.has(src)) return;
    const im = new Image();
    im.decoding = "async";
    im.src = src;
    readerPrefetchImages.set(src, im);
    while (readerPrefetchImages.size > 36) {
      const oldest = readerPrefetchImages.keys().next().value;
      readerPrefetchImages.delete(oldest);
    }
  }

  async function prefetchNextChapter() {
    if (!reader.open || !Array.isArray(reader.chapters)) return;
    const nextCh = reader.chapters[reader.chapterIdx + 1];
    if (!nextCh || !nextCh.id || Number(nextCh.pages) <= 0) return;
    const saver = Boolean(appState.dataSaver);
    const key = chapterCacheKey(nextCh.id, saver);
    const existing = chapterPagesCache.get(key);
    if (existing) {
      existing.slice(0, 3).forEach(prefetchImageUrl);
      return;
    }
    if (chapterPrefetchInFlight.has(key)) return;
    chapterPrefetchInFlight.add(key);
    try {
      const res = await apiGetPages(nextCh.id, saver);
      if (res && res.ok && Array.isArray(res.pages) && res.pages.length) {
        cacheChapterPages(nextCh.id, saver, res.pages);
        res.pages.slice(0, 3).forEach(prefetchImageUrl);
      }
    } catch (_) {
      // silent background prefetch
    } finally {
      chapterPrefetchInFlight.delete(key);
    }
  }

  async function openChapterReader(manga, chaptersList, chIdx, startPage = 0) {
    const ch = chaptersList[chIdx];
    if (!ch) return;
    if (!ch.pages || Number(ch.pages) <= 0) {
      showToast("This chapter has no in-app pages available on MangaDex.");
      return;
    }
    const saver = Boolean(appState.dataSaver);
    const cached = chapterPagesCache.get(chapterCacheKey(ch.id, saver));
    const hasCached = Array.isArray(cached) && cached.length > 0;

    reader = {
      open: true,
      manga,
      chapters: chaptersList,
      chapterIdx: chIdx,
      chapter: ch,
      pages: hasCached ? cached : [],
      loading: !hasCached,
      error: "",
      pageIdx: hasCached ? Math.min(startPage, cached.length - 1) : startPage,
      hudHidden: false,
    };
    document.body.classList.add("in-reader");
    document.getElementById("reader").classList.remove("hidden");
    pushNav();

    if (hasCached) {
      recordHistory(manga, ch, reader.pageIdx, cached.length);
      renderReader();
      preloadAheadPages();
      return;
    }

    renderReader();

    try {
      const res = await apiGetPages(ch.id, saver);
      if (!reader.open || reader.chapter?.id !== ch.id) return;
      if (res && res.ok && Array.isArray(res.pages) && res.pages.length) {
        cacheChapterPages(ch.id, saver, res.pages);
        reader.pages = res.pages;
        reader.pageIdx = Math.min(startPage, res.pages.length - 1);
        recordHistory(manga, ch, reader.pageIdx, res.pages.length);
      } else {
        reader.error = (res && res.error) || "No readable pages found for this chapter.";
      }
    } catch (e) {
      if (!reader.open || reader.chapter?.id !== ch.id) return;
      reader.error = String(e || "Failed to load chapter pages.");
    } finally {
      if (reader.open && reader.chapter?.id === ch.id) {
        reader.loading = false;
        renderReader();
        preloadAheadPages();
      }
    }
  }

  function preloadAheadPages() {
    if (!reader.open || !reader.pages.length) return;
    for (let i = 1; i <= 4; i++) {
      const idx = reader.pageIdx + i;
      if (idx < reader.pages.length) {
        prefetchImageUrl(reader.pages[idx]);
      }
    }
    if (reader.pageIdx > 0) {
      prefetchImageUrl(reader.pages[reader.pageIdx - 1]);
    }
    const remaining = reader.pages.length - 1 - reader.pageIdx;
    if (remaining <= 4) {
      prefetchNextChapter();
    }
  }

  function closeReader(skipPop = false) {
    reader.open = false;
    document.body.classList.remove("in-reader");
    const rEl = document.getElementById("reader");
    if (rEl) {
      rEl.classList.add("hidden");
      rEl.innerHTML = "";
    }
    if (!skipPop && navIdx > 0 && navHist[navIdx]?.readerOpen) {
      navGo(-1);
    } else {
      renderMain();
    }
  }

  function readerGoChapter(delta) {
    const nextIdx = reader.chapterIdx + delta;
    if (nextIdx < 0 || nextIdx >= reader.chapters.length) {
      showToast(delta > 0 ? "You reached the latest loaded chapter" : "Already at the first chapter");
      return;
    }
    openChapterReader(reader.manga, reader.chapters, nextIdx, 0);
  }

  function readerTurnPage(delta) {
    const mode = appState.readerMode || "strip";
    if (mode === "strip") {
      const vp = document.getElementById("reader-viewport");
      if (vp) vp.scrollBy({ top: delta * (window.innerHeight * 0.8), behavior: "smooth" });
      return;
    }
    const step = mode === "double" ? 2 : 1;
    const next = reader.pageIdx + delta * step;
    if (next < 0) {
      readerGoChapter(-1);
      return;
    }
    if (next >= reader.pages.length) {
      readerGoChapter(1);
      return;
    }
    reader.pageIdx = next;
    recordHistory(reader.manga, reader.chapter, reader.pageIdx, reader.pages.length);
    renderReader();
    preloadAheadPages();
  }

  /* ---------- Reader zoom + drag-to-pan ---------- */
  const STRIP_ZOOM_MIN = 60, STRIP_ZOOM_MAX = 220, PAGE_ZOOM_MIN = 100, PAGE_ZOOM_MAX = 320;
  let readerDragMoved = false;

  function clampNum(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

  function currentReaderZoom() {
    const mode = appState.readerMode || "strip";
    return mode === "strip"
      ? clampNum(Number(appState.readerZoom) || 100, STRIP_ZOOM_MIN, STRIP_ZOOM_MAX)
      : clampNum(Number(appState.pageZoom) || 100, PAGE_ZOOM_MIN, PAGE_ZOOM_MAX);
  }

  function consumeReaderDrag() {
    if (!readerDragMoved) return false;
    readerDragMoved = false;
    return true;
  }

  function applyReaderZoomDom() {
    const vp = document.getElementById("reader-viewport");
    if (!vp) return;
    const mode = appState.readerMode || "strip";
    const z = currentReaderZoom();
    if (mode === "strip") {
      vp.querySelectorAll(".reader-strip img").forEach((img) => { img.style.width = `${Math.round(8.6 * z)}px`; });
    } else {
      const stage = document.getElementById("reader-spread-stage");
      if (stage) {
        stage.style.setProperty("--pz", String(z / 100));
        stage.classList.toggle("zoomed", z > 100);
      }
    }
    vp.classList.toggle("zoomed", z > 100);
    const lbl = document.getElementById("btn-r-zoom-reset");
    if (lbl) lbl.textContent = `${z}%`;
  }

  function setReaderZoom(next, anchor) {
    const mode = appState.readerMode || "strip";
    const isStrip = mode === "strip";
    const prev = currentReaderZoom();
    const z = Math.round(clampNum(next, isStrip ? STRIP_ZOOM_MIN : PAGE_ZOOM_MIN, isStrip ? STRIP_ZOOM_MAX : PAGE_ZOOM_MAX));
    if (z === prev) return;
    const vp = document.getElementById("reader-viewport");
    let ax = 0, ay = 0, rx = 0, ry = 0;
    if (vp) {
      const rect = vp.getBoundingClientRect();
      ax = anchor ? anchor.x - rect.left : vp.clientWidth / 2;
      ay = anchor ? anchor.y - rect.top : vp.clientHeight / 2;
      rx = (vp.scrollLeft + ax) / Math.max(1, vp.scrollWidth);
      ry = (vp.scrollTop + ay) / Math.max(1, vp.scrollHeight);
    }
    if (isStrip) appState.readerZoom = z; else appState.pageZoom = z;
    applyReaderZoomDom();
    if (vp) {
      const prevBehavior = vp.style.scrollBehavior;
      vp.style.scrollBehavior = "auto";
      vp.scrollLeft = rx * vp.scrollWidth - ax;
      vp.scrollTop = ry * vp.scrollHeight - ay;
      vp.style.scrollBehavior = prevBehavior;
    }
    persistState();
  }

  function stepReaderZoom(dir, anchor) {
    const z = currentReaderZoom();
    const step = z >= 150 ? 20 : 10;
    setReaderZoom(z + dir * step, anchor);
  }

  function resetReaderZoom() {
    setReaderZoom(100);
  }

  function wireReaderPanAndZoom(vp) {
    // Ctrl + wheel (and trackpad pinch) zooms around the cursor instead of zooming the whole window
    vp.addEventListener("wheel", (e) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      stepReaderZoom(e.deltaY < 0 ? 1 : -1, { x: e.clientX, y: e.clientY });
    }, { passive: false });

    let pan = null;
    vp.addEventListener("pointerdown", (e) => {
      readerDragMoved = false;
      if (e.pointerType !== "mouse" || e.button !== 0) return;
      if (e.target.closest("button, select, input, a")) return;
      const rect = vp.getBoundingClientRect();
      // Ignore presses on the native scrollbars
      if (e.clientX - rect.left >= vp.clientWidth || e.clientY - rect.top >= vp.clientHeight) return;
      e.preventDefault();
      pan = { id: e.pointerId, x: e.clientX, y: e.clientY, sl: vp.scrollLeft, st: vp.scrollTop, active: false };
    });
    vp.addEventListener("pointermove", (e) => {
      if (!pan || e.pointerId !== pan.id) return;
      const dx = e.clientX - pan.x;
      const dy = e.clientY - pan.y;
      if (!pan.active) {
        if (Math.abs(dx) < 5 && Math.abs(dy) < 5) return;
        pan.active = true;
        readerDragMoved = true;
        vp.classList.add("panning");
        vp.style.scrollBehavior = "auto";
        try { vp.setPointerCapture(e.pointerId); } catch (_) {}
      }
      vp.scrollLeft = pan.sl - dx;
      vp.scrollTop = pan.st - dy;
    });
    const endPan = (e) => {
      if (!pan || (e && e.pointerId !== pan.id)) return;
      if (pan.active) {
        vp.classList.remove("panning");
        vp.style.scrollBehavior = "";
        try { vp.releasePointerCapture(pan.id); } catch (_) {}
      }
      pan = null;
    };
    vp.addEventListener("pointerup", endPan);
    vp.addEventListener("pointercancel", endPan);
  }

  function renderReader() {
    const rEl = document.getElementById("reader");
    if (!rEl || !reader.open) return;
    const theme = appState.readerTheme || "ink";
    const bright = Math.max(55, Math.min(100, Number(appState.readerBrightness || 100)));
    const rtl = isReaderRtl();
    rEl.classList.toggle("hud-hidden", reader.hudHidden);
    rEl.classList.toggle("theme-oled", theme === "oled");
    rEl.classList.toggle("theme-paper", theme === "paper");
    const ch = reader.chapter;
    const mode = appState.readerMode || "strip";
    const zoom = clampNum(Number(appState.readerZoom) || 100, STRIP_ZOOM_MIN, STRIP_ZOOM_MAX);
    const pageZoom = clampNum(Number(appState.pageZoom) || 100, PAGE_ZOOM_MIN, PAGE_ZOOM_MAX);
    const activeZoom = mode === "strip" ? zoom : pageZoom;
    const hasPrev = reader.chapterIdx > 0;
    const hasNext = reader.chapterIdx < reader.chapters.length - 1;
    const imgFilter = bright < 100 ? `filter:brightness(${bright}%);` : "";

    const pageHtml = reader.loading
      ? `<div class="empty-state" style="color:${theme === "paper" ? "#5d5850" : "#d4d4cd"};"><strong>Loading Chapter ${esc(ch.chapter || "1")}...</strong><span>${offlineMap[ch.id] ? "Loading from local offline storage" : "Fetching high-resolution pages"}</span></div>`
      : reader.error
        ? `<div class="empty-state" style="color:#f3d2cc;">
            <strong>${esc(reader.error)}</strong>
            <button class="r-btn" id="btn-r-retry" type="button">Retry Chapter</button>
          </div>`
        : mode === "strip"
          ? `<div class="reader-strip">
              ${reader.pages.map((u, idx) => `
                <img src="${esc(proxiedImg(u))}" data-page-idx="${idx}" alt="Page ${idx + 1}" draggable="false" loading="${idx < 4 ? "eager" : "lazy"}" style="width:${Math.round(8.6 * zoom)}px;${imgFilter}" onerror="if(!this.dataset.retried){this.dataset.retried='1';this.src=this.src+'&retry=1';}" />
              `).join("")}
            </div>
            <div class="reader-end-bar">
              <div style="font-size:13px;opacity:0.75;">End of Chapter ${esc(ch.chapter || "1")} (${reader.pages.length} pages)</div>
              <div class="reader-group">
                <button class="r-btn" id="btn-end-prev" type="button" ${hasPrev ? "" : "disabled"}>&larr; Prev Chapter</button>
                <button class="r-btn red" id="btn-end-next" type="button" ${hasNext ? "" : "disabled"}>One more chapter &rarr;</button>
              </div>
            </div>`
          : `<div class="reader-spread ${mode === "double" ? "double" : ""} ${rtl ? "rtl" : ""} ${pageZoom > 100 ? "zoomed" : ""}" id="reader-spread-stage" style="--pz:${pageZoom / 100};">
              <img src="${esc(proxiedImg(reader.pages[reader.pageIdx]))}" alt="Page ${reader.pageIdx + 1}" draggable="false" style="${imgFilter}" onerror="if(!this.dataset.retried){this.dataset.retried='1';this.src=this.src+'&retry=1';}" />
              ${mode === "double" && reader.pages[reader.pageIdx + 1] ? `<img src="${esc(proxiedImg(reader.pages[reader.pageIdx + 1]))}" alt="Page ${reader.pageIdx + 2}" draggable="false" style="${imgFilter}" onerror="if(!this.dataset.retried){this.dataset.retried='1';this.src=this.src+'&retry=1';}" />` : ""}
            </div>`;

    rEl.innerHTML = `
      <header class="reader-tools" id="reader-tools">
        <div class="reader-group">
          <button class="r-btn" id="btn-r-back" type="button">&larr; Back</button>
          <span class="reader-title" title="${esc(reader.manga.title)}">${esc(reader.manga.title)}</span>
        </div>
        <div class="reader-group">
          <button class="r-btn" id="btn-r-prevch" type="button" ${hasPrev ? "" : "disabled"}>&larr;</button>
          <select class="r-select" id="sel-r-chapter">
            ${reader.chapters.map((c, idx) => `
              <option value="${idx}" ${idx === reader.chapterIdx ? "selected" : ""}>Ch. ${esc(c.chapter || "?")}${c.title ? ` - ${esc(c.title.slice(0, 32))}` : ""}</option>
            `).join("")}
          </select>
          <button class="r-btn red" id="btn-r-nextch" type="button" ${hasNext ? "" : "disabled"}>Next &rarr;</button>
        </div>
        <div class="reader-group">
          <select class="r-select" id="sel-r-mode" title="Reading Mode (M)">
            <option value="strip" ${mode === "strip" ? "selected" : ""}>Long Strip</option>
            <option value="single" ${mode === "single" ? "selected" : ""}>Single Page</option>
            <option value="double" ${mode === "double" ? "selected" : ""}>Double Spread</option>
          </select>
          ${mode !== "strip" ? `<button class="r-btn" id="btn-r-dir" type="button" title="Toggle Japanese Right-to-Left / Left-to-Right">${rtl ? "RTL" : "LTR"}</button>` : ""}
          <span class="r-zoom" role="group" aria-label="Zoom">
            <button class="r-btn r-icon" id="btn-r-zoom-out" type="button" title="Zoom out (-)" aria-label="Zoom out">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5 21 21M7.5 10.5h6"/></svg>
            </button>
            <button class="r-btn r-zoom-val" id="btn-r-zoom-reset" type="button" title="Reset zoom (0)">${activeZoom}%</button>
            <button class="r-btn r-icon" id="btn-r-zoom-in" type="button" title="Zoom in (+ or Ctrl + scroll)" aria-label="Zoom in">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5 21 21M7.5 10.5h6M10.5 7.5v6"/></svg>
            </button>
          </span>
          <select class="r-select" id="sel-r-theme" title="Reader Theme">
            <option value="ink" ${theme === "ink" ? "selected" : ""}>Dark Ink</option>
            <option value="oled" ${theme === "oled" ? "selected" : ""}>OLED Black</option>
            <option value="paper" ${theme === "paper" ? "selected" : ""}>Warm Paper</option>
          </select>
          <select class="r-select" id="sel-r-bright" title="Night Brightness">
            ${[100, 85, 70, 55].map((b) => `<option value="${b}" ${bright === b ? "selected" : ""}>☀ ${b}%</option>`).join("")}
          </select>
          <button class="r-btn" id="btn-r-saver" type="button" title="Toggle HD / Data Saver">${appState.dataSaver ? "Saver" : "HD"}</button>
          ${isTauri ? `<button class="r-btn" id="btn-r-fs" type="button" title="Fullscreen (F)">Full</button>` : ""}
        </div>
      </header>

      <div class="reader-viewport ${activeZoom > 100 ? "zoomed" : ""}" id="reader-viewport" tabindex="0">
        ${pageHtml}
      </div>

      ${reader.pages.length ? `
        <button class="r-side-arrow left" id="btn-r-side-prev" type="button" title="${mode === "strip" ? "Previous Chapter" : (rtl ? "Next Page (RTL)" : "Previous Page")}" ${(mode === "strip" && !hasPrev) ? "disabled" : ""}>&#8249;</button>
        <button class="r-side-arrow right" id="btn-r-side-next" type="button" title="${mode === "strip" ? "Next Chapter" : (rtl ? "Previous Page (RTL)" : "Next Page")}" ${(mode === "strip" && !hasNext) ? "disabled" : ""}>&#8250;</button>
        <div class="reader-page-pill" id="reader-page-pill-wrap">
          <span id="reader-page-pill">${offlineMap[ch.id] ? "Offline · " : ""}Ch. ${esc(ch.chapter || "1")} · ${reader.pageIdx + 1} / ${reader.pages.length}</span>
          <span class="r-mini-arrows">
            <button class="r-arrow-mini" id="btn-r-arr-up" type="button" title="${mode === "strip" ? "Scroll Up (Up Arrow)" : "Previous Page"}">&uarr;</button>
            <button class="r-arrow-mini" id="btn-r-arr-down" type="button" title="${mode === "strip" ? "Scroll Down (Down Arrow)" : "Next Page"}">&darr;</button>
            <button class="r-arrow-mini" id="btn-r-arr-left" type="button" title="Previous Chapter (Shift+Left)" ${hasPrev ? "" : "disabled"}>&larr;</button>
            <button class="r-arrow-mini" id="btn-r-arr-right" type="button" title="Next Chapter (Shift+Right)" ${hasNext ? "" : "disabled"}>&rarr;</button>
          </span>
        </div>
      ` : ""}
    `;

    // Wire reader events
    document.getElementById("btn-r-back")?.addEventListener("click", () => closeReader());
    document.getElementById("btn-r-prevch")?.addEventListener("click", () => readerGoChapter(-1));
    document.getElementById("btn-r-nextch")?.addEventListener("click", () => readerGoChapter(1));
    document.getElementById("btn-end-prev")?.addEventListener("click", () => readerGoChapter(-1));
    document.getElementById("btn-end-next")?.addEventListener("click", () => readerGoChapter(1));
    document.getElementById("btn-r-retry")?.addEventListener("click", () => openChapterReader(reader.manga, reader.chapters, reader.chapterIdx, 0));
    document.getElementById("btn-r-side-prev")?.addEventListener("click", (e) => {
      e.stopPropagation();
      if (mode === "strip") readerGoChapter(-1);
      else readerTurnPage(rtl ? 1 : -1);
    });
    document.getElementById("btn-r-side-next")?.addEventListener("click", (e) => {
      e.stopPropagation();
      if (mode === "strip") readerGoChapter(1);
      else readerTurnPage(rtl ? -1 : 1);
    });
    document.getElementById("btn-r-arr-up")?.addEventListener("click", (e) => {
      e.stopPropagation();
      if (mode === "strip") document.getElementById("reader-viewport")?.scrollBy({ top: -(window.innerHeight * 0.72), behavior: "smooth" });
      else readerTurnPage(-1);
    });
    document.getElementById("btn-r-arr-down")?.addEventListener("click", (e) => {
      e.stopPropagation();
      if (mode === "strip") document.getElementById("reader-viewport")?.scrollBy({ top: window.innerHeight * 0.72, behavior: "smooth" });
      else readerTurnPage(1);
    });
    document.getElementById("btn-r-arr-left")?.addEventListener("click", (e) => { e.stopPropagation(); readerGoChapter(-1); });
    document.getElementById("btn-r-arr-right")?.addEventListener("click", (e) => { e.stopPropagation(); readerGoChapter(1); });
    document.getElementById("btn-r-dir")?.addEventListener("click", () => {
      appState.readerDirection = rtl ? "ltr" : "rtl";
      persistState();
      renderReader();
      showToast(`Page direction: ${appState.readerDirection.toUpperCase()}`);
    });
    document.getElementById("sel-r-theme")?.addEventListener("change", (e) => {
      e.target.blur();
      appState.readerTheme = e.target.value;
      persistState();
      renderReader();
    });
    document.getElementById("sel-r-bright")?.addEventListener("change", (e) => {
      e.target.blur();
      appState.readerBrightness = Number(e.target.value);
      persistState();
      renderReader();
    });
    document.getElementById("sel-r-chapter")?.addEventListener("change", (e) => {
      e.target.blur();
      openChapterReader(reader.manga, reader.chapters, Number(e.target.value), 0);
    });
    document.getElementById("sel-r-mode")?.addEventListener("change", (e) => {
      e.target.blur();
      appState.readerMode = e.target.value;
      persistState();
      renderReader();
    });
    document.getElementById("btn-r-zoom-in")?.addEventListener("click", (e) => { e.stopPropagation(); stepReaderZoom(1); });
    document.getElementById("btn-r-zoom-out")?.addEventListener("click", (e) => { e.stopPropagation(); stepReaderZoom(-1); });
    document.getElementById("btn-r-zoom-reset")?.addEventListener("click", (e) => { e.stopPropagation(); resetReaderZoom(); });
    rEl.addEventListener("dragstart", (e) => e.preventDefault());
    document.getElementById("btn-r-saver")?.addEventListener("click", () => {
      appState.dataSaver = !appState.dataSaver;
      persistState();
      openChapterReader(reader.manga, reader.chapters, reader.chapterIdx, reader.pageIdx);
    });
    document.getElementById("btn-r-fs")?.addEventListener("click", () => invoke && invoke("window_toggle_fullscreen"));

    const vp = document.getElementById("reader-viewport");
    if (vp) {
      vp.focus({ preventScroll: true });
      wireReaderPanAndZoom(vp);
      if (mode === "strip") {
        let trackT = null;
        vp.addEventListener("scroll", () => {
          if (trackT) return;
          trackT = setTimeout(() => {
            trackT = null;
            const imgs = vp.querySelectorAll(".reader-strip img");
            const mid = vp.scrollTop + vp.clientHeight * 0.35;
            let cur = 0;
            for (let i = 0; i < imgs.length; i++) {
              if (imgs[i].offsetTop <= mid) cur = i;
              else break;
            }
            if (cur !== reader.pageIdx) {
              reader.pageIdx = cur;
              const pill = document.getElementById("reader-page-pill");
              if (pill) pill.textContent = `${offlineMap[ch.id] ? "Offline · " : ""}Ch. ${ch.chapter || "1"} · ${cur + 1} / ${reader.pages.length}`;
              recordHistory(reader.manga, ch, cur, reader.pages.length);
              preloadAheadPages();
            } else if (vp.scrollHeight > 0 && (vp.scrollTop + vp.clientHeight) / vp.scrollHeight >= 0.72) {
              prefetchNextChapter();
            }
          }, 180);
        });
        vp.addEventListener("click", (e) => {
          if (consumeReaderDrag()) return;
          if (e.target.closest("button, select")) return;
          reader.hudHidden = !reader.hudHidden;
          rEl.classList.toggle("hud-hidden", reader.hudHidden);
        });
      } else {
        const spread = document.getElementById("reader-spread-stage");
        if (spread) {
          spread.addEventListener("click", (e) => {
            if (consumeReaderDrag()) return;
            const rect = spread.getBoundingClientRect();
            const relX = (e.clientX - rect.left) / rect.width;
            if (relX < 0.32) readerTurnPage(rtl ? 1 : -1);
            else if (relX > 0.68) readerTurnPage(rtl ? -1 : 1);
            else {
              reader.hudHidden = !reader.hudHidden;
              rEl.classList.toggle("hud-hidden", reader.hudHidden);
            }
          });
        }
      }
    }
  }

  /* ==================== RENDERING: CATALOG, SAVED, HISTORY & DETAIL ==================== */
  function renderCardHtml(m, extraSub = "") {
    const saved = isSaved(m.id);
    const hist = getHistoryForManga(m.id);
    const coverUrl = proxiedImg(m.coverThumb || m.coverLarge);
    const subParts = [m.type || "Manga"];
    if (extraSub) subParts.push(extraSub);
    else if (m.follows) subParts.push(formatFollows(m.follows));
    else if (m.year) subParts.push(String(m.year));

    return `
      <article class="card">
        <button class="save-btn ${saved ? "yes" : ""}" data-save-id="${esc(m.id)}" type="button" title="${saved ? "Saved" : "Save to Library"}" aria-label="Bookmark">
          <svg viewBox="0 0 24 24" fill="${saved ? "currentColor" : "none"}" stroke="currentColor" stroke-width="2" stroke-linejoin="round">
            <path d="M6 3h12a1 1 0 0 1 1 1v17l-7-4.5L5 21V4a1 1 0 0 1 1-1z"/>
          </svg>
        </button>
        <button class="pick" data-open-manga="${esc(m.id)}" type="button">
          <div class="cover">
            ${coverUrl ? `<img src="${esc(coverUrl)}" alt="${esc(m.title)}" loading="lazy" onerror="this.style.display='none';this.nextElementSibling.style.display='flex';" />` : ""}
            <div class="cover-fallback" style="display:${coverUrl ? "none" : "flex"};">${esc(m.title)}</div>
            ${hist ? `<span class="cover-badge">Ch. ${esc(hist.chapterNum)}</span>` : ""}
          </div>
          <strong>${esc(m.title)}</strong>
          <small>${esc(subParts.join(" · "))}</small>
        </button>
      </article>
    `;
  }

  function renderHeroBanner() {
    const lastRead = (appState.history || [])[0] || null;
    const covers = heroCovers.length
      ? heroCovers
      : (catalogData.items || []).map((x) => x.coverThumb || x.coverLarge).filter(Boolean).slice(0, 15);
    const cols = [[], [], [], [], []];
    for (let i = 0; i < 15; i++) {
      cols[i % 5].push(covers[i % Math.max(1, covers.length)] || "");
    }
    return `
      <header class="hero-banner">
        <div class="hero-collage" aria-hidden="true">
          ${cols.map((col) => `
            <div class="hero-collage-col">
              ${col.map((u) => `<div class="hero-panel">${u ? `<img src="${esc(proxiedImg(u))}" alt="" loading="lazy" onerror="this.style.display='none';" />` : ""}</div>`).join("")}
            </div>
          `).join("")}
        </div>
        <div class="hero-fade"></div>
        <div class="hero-embers" aria-hidden="true">
          <b style="left:58%;top:24%;animation-delay:0s;"></b>
          <b style="left:72%;top:62%;animation-delay:1.4s;"></b>
          <b style="left:81%;top:32%;animation-delay:2.6s;"></b>
          <b style="left:65%;top:78%;animation-delay:0.8s;"></b>
          <b style="left:90%;top:50%;animation-delay:3.2s;"></b>
          <b style="left:48%;top:42%;animation-delay:2.1s;"></b>
        </div>
        <div class="hero-copy">
          <span class="eyebrow-tag">Manga &amp; Manhwa</span>
          <h1 class="hero-h1">One more<br/>chapter<i>.</i></h1>
          <p class="hero-sub">
            ${lastRead
              ? `Continue ${esc(lastRead.manga.title)} at Chapter ${esc(lastRead.chapterNum)}.`
              : "Read in dark ink. Collect the print editions."}
          </p>
          <div class="hero-actions">
            ${lastRead
              ? `<button class="pill-black" id="btn-hero-continue" type="button">Continue Ch. ${esc(lastRead.chapterNum)} &rarr;</button>`
              : `<button class="pill-black" id="btn-hero-start" type="button">Start reading &rarr;</button>`}
            <button class="pill-ghost" id="btn-hero-random" type="button">Surprise me</button>
          </div>
        </div>
      </header>
    `;
  }

  function renderBrowseView() {
    const startNum = catalogData.total > 0 ? filters.offset + 1 : 0;
    const endNum = Math.min(catalogData.total, filters.offset + catalogData.items.length);
    const hasPrev = filters.offset > 0;
    const hasNext = filters.offset + filters.limit < catalogData.total;

    return `
      ${renderHeroBanner()}

      <div class="col-bar">
        <h2 class="col-h2">The collection</h2>
        <div class="search-pill">
          <svg class="search-ico" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 21l-4.35-4.35"/><circle cx="11" cy="11" r="7"/></svg>
          <input id="inp-search" type="text" value="${esc(filters.query)}" placeholder="Search by title" autocomplete="off" spellcheck="false" />
          ${filters.query ? `<button class="search-clear" id="btn-clear-search" type="button">&times;</button>` : ""}
        </div>
      </div>

      <div class="toolbar">
        <div class="chip-group">
          ${[
            ["all", "All"],
            ["manga", "Manga"],
            ["manhwa", "Manhwa"],
            ["manhua", "Manhua"],
          ].map(([val, lbl]) => `
            <button class="chip ${filters.origin === val ? "on" : ""}" data-origin="${val}" type="button">${lbl}</button>
          `).join("")}
        </div>

        <div class="select-group">
          <div class="genre-wrap">
            <button class="chip ${filters.genres.length ? "on" : ""}" id="btn-genre-toggle" type="button">
              Genres${filters.genres.length ? ` (${filters.genres.length})` : ""} &#9662;
            </button>
            ${genrePopoverOpen ? `
              <div class="genre-pop" id="genre-pop">
                <div class="genre-pop-head">
                  <label><input type="checkbox" id="chk-match-all" ${filters.matchAllGenres ? "checked" : ""} /> Match all selected</label>
                  <button class="link-red" id="btn-clear-genres" type="button">Clear genres</button>
                </div>
                <div class="genre-grid">
                  ${GENRES.map((g) => `
                    <label class="genre-item">
                      <input type="checkbox" data-genre="${esc(g)}" ${filters.genres.includes(g) ? "checked" : ""} />
                      <span>${esc(g)}</span>
                    </label>
                  `).join("")}
                </div>
              </div>
            ` : ""}
          </div>

          <select class="tool-select" id="sel-lang" aria-label="Language">
            ${[
              ["all", "All languages"],
              ["en", "English"],
              ["ja", "Japanese"],
              ["ko", "Korean"],
              ["es", "Spanish"],
              ["fr", "French"],
              ["pt-br", "Portuguese (BR)"],
              ["de", "German"],
            ].map(([v, l]) => `<option value="${v}" ${filters.language === v ? "selected" : ""}>${l}</option>`).join("")}
          </select>

          <select class="tool-select" id="sel-status" aria-label="Status">
            ${[
              ["all", "All statuses"],
              ["ongoing", "Ongoing"],
              ["completed", "Completed"],
              ["hiatus", "Hiatus"],
              ["cancelled", "Cancelled"],
            ].map(([v, l]) => `<option value="${v}" ${filters.status === v ? "selected" : ""}>${l}</option>`).join("")}
          </select>

          <select class="tool-select" id="sel-sort" aria-label="Sort titles">
            ${[
              ["popular", "Most popular"],
              ["rating", "Highest rated"],
              ["latest", "Latest chapters"],
              ["title_asc", "Title A-Z"],
              ["title_desc", "Title Z-A"],
            ].map(([v, l]) => `<option value="${v}" ${filters.sort === v ? "selected" : ""}>${l}</option>`).join("")}
          </select>
        </div>
      </div>

      <div class="meta-sub">
        <span>${catalogLoading ? "Loading titles..." : `${Number(catalogData.total || 0).toLocaleString("en-US")} titles`}</span>
        ${filters.genres.length ? `<span>Genres: ${esc(filters.genres.join(", "))}</span>` : ""}
      </div>

      ${catalogError ? `
        <div class="empty-state">
          <strong>${esc(catalogError)}</strong>
          <button class="pill-black" id="btn-retry-cat" type="button">Retry Catalog</button>
        </div>
      ` : catalogLoading ? `
        <div class="manga-grid">
          ${Array.from({ length: 18 }).map(() => `
            <div>
              <div class="skeleton-cover"></div>
              <div class="skeleton-line"></div>
              <div class="skeleton-line short"></div>
            </div>
          `).join("")}
        </div>
      ` : catalogData.items.length === 0 ? `
        <div class="empty-state">
          <strong>No titles match those filters.</strong>
          <button class="pill-ghost" id="btn-reset-filters" type="button">Clear all filters</button>
        </div>
      ` : `
        <div class="manga-grid">
          ${catalogData.items.map((m) => renderCardHtml(m)).join("")}
        </div>
        <div class="pager">
          <button class="chip" id="btn-prev-page" type="button" ${hasPrev ? "" : "disabled"}>&larr; Prev</button>
          <span class="pager-info">${startNum.toLocaleString("en-US")} - ${endNum.toLocaleString("en-US")} of ${Number(catalogData.total).toLocaleString("en-US")}</span>
          <button class="chip" id="btn-next-page" type="button" ${hasNext ? "" : "disabled"}>Next &rarr;</button>
        </div>
      `}
    `;
  }

  function renderSavedView() {
    const items = Object.values(appState.saved || {}).sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
    const newCount = savedUpdates.filter((u) => u.isNew).length;
    return `
      <div class="col-bar" style="margin-bottom:20px;">
        <h2 class="col-h2">Saved</h2>
        <div class="detail-tabs" style="margin-bottom:0;border-bottom:none;gap:22px;">
          <button class="detail-tab-btn ${savedSubTab === "library" ? "active" : ""}" data-saved-tab="library" type="button">
            Library <span class="detail-tab-count">${items.length}</span>
          </button>
          <button class="detail-tab-btn ${savedSubTab === "updates" ? "active" : ""}" data-saved-tab="updates" type="button">
            Updates ${newCount > 0 ? `<span class="detail-tab-count">${newCount} new</span>` : ""}
          </button>
          <button class="detail-tab-btn ${savedSubTab === "offline" ? "active" : ""}" data-saved-tab="offline" type="button">
            Offline <span class="detail-tab-count">${offlineDownloads.length}</span>
          </button>
        </div>
      </div>

      ${savedSubTab === "library" ? (items.length === 0 ? `
        <div class="empty-state">
          <strong>Your shelf is empty.</strong>
          <span>Click the bookmark icon on any cover to save it here.</span>
          <button class="pill-black" data-tab-jump="browse" type="button">Browse collection &rarr;</button>
        </div>
      ` : `
        <div class="manga-grid">
          ${items.map((m) => renderCardHtml(m)).join("")}
        </div>
      `) : savedSubTab === "updates" ? `
        <div class="chapters-head" style="margin-bottom:14px;">
          <span style="font-size:13px;color:var(--muted);">
            ${savedUpdatesLoading ? "Checking latest chapters across your saved titles..." : (savedUpdates.length ? `${newCount} unread release${newCount === 1 ? "" : "s"} across ${savedUpdates.length} saved titles` : "Check your saved titles for newly released chapters.")}
          </span>
          <button class="btn-editorial-outline" style="height:34px;padding:0 14px;font-size:13px;" id="btn-check-updates" type="button" ${savedUpdatesLoading ? "disabled" : ""}>${savedUpdatesLoading ? "Checking..." : "Check updates"}</button>
        </div>
        ${items.length === 0 ? `
          <div class="empty-state"><strong>Save a few series first to track new chapters here.</strong></div>
        ` : savedUpdatesLoading && !savedUpdates.length ? `
          <div class="empty-state">Scanning MangaDex &amp; WeebCentral for new releases...</div>
        ` : savedUpdates.length === 0 ? `
          <div class="empty-state">
            <strong>Click "Check updates" to scan for new chapters.</strong>
          </div>
        ` : `
          <div class="offer-ledger">
            ${savedUpdates.map((u, idx) => `
              <div class="update-ledger-row">
                <div style="display:flex;align-items:center;gap:12px;min-width:220px;flex:1;">
                  ${u.cover ? `<img class="offer-book-thumb" src="${esc(proxiedImg(u.cover))}" alt="" onerror="this.style.display='none';" />` : ""}
                  <div style="min-width:0;">
                    <strong style="font-size:14.5px;display:block;">
                      ${u.isNew ? `<span class="update-new-dot"></span>` : ""}${esc(u.title)}
                    </strong>
                    <small style="font-size:12px;color:var(--muted);">
                      Latest: Ch. ${esc(u.latestChapter?.chapter || "?")}${u.lastReadNum ? ` · Last read: Ch. ${esc(u.lastReadNum)}` : ""} · ${esc(u.source)}
                    </small>
                  </div>
                </div>
                <div style="display:flex;align-items:center;gap:10px;">
                  <button class="ledger-buy-btn" data-read-update-idx="${idx}" type="button">Read Ch. ${esc(u.latestChapter?.chapter || "?")} &rarr;</button>
                  <button class="text-action" data-open-manga="${esc(u.mangaId)}" type="button">Series</button>
                </div>
              </div>
            `).join("")}
          </div>
        `}
      ` : `
        <div class="chapters-head" style="margin-bottom:14px;">
          <span style="font-size:13px;color:var(--muted);">${offlineDownloads.length} downloaded chapter${offlineDownloads.length === 1 ? "" : "s"} · ${formatBytes(offlineTotalBytes)} on disk</span>
          <button class="text-action" id="btn-refresh-offline" type="button">Refresh</button>
        </div>
        ${offlineDownloads.length === 0 ? `
          <div class="empty-state">
            <strong>No offline chapters downloaded yet.</strong>
            <span>Click the &darr; icon next to any chapter (or "Download all" on a volume) to save it for flights and offline reading.</span>
          </div>
        ` : `
          <div class="offer-ledger">
            ${offlineDownloads.map((dl, idx) => `
              <div class="update-ledger-row">
                <div style="display:flex;align-items:center;gap:12px;min-width:220px;flex:1;">
                  ${dl.mangaCover ? `<img class="offer-book-thumb" src="${esc(proxiedImg(dl.mangaCover))}" alt="" onerror="this.style.display='none';" />` : ""}
                  <div style="min-width:0;">
                    <strong style="font-size:14.5px;display:block;">${esc(dl.mangaTitle)} · Ch. ${esc(dl.chapterNum)}</strong>
                    <small style="font-size:12px;color:var(--muted);">${dl.pageCount} pages · ${formatBytes(dl.bytes)} · Ready offline</small>
                  </div>
                </div>
                <div style="display:flex;align-items:center;gap:12px;">
                  <button class="ledger-buy-btn" data-read-offline-idx="${idx}" type="button">Read offline &rarr;</button>
                  <button class="text-action" data-del-offline="${esc(dl.chapterId)}" type="button">Remove</button>
                </div>
              </div>
            `).join("")}
          </div>
        `}
      `}
    `;
  }

  function renderHistoryView() {
    const list = appState.history || [];
    return `
      <div class="col-bar">
        <h2 class="col-h2">Reading history</h2>
        ${list.length ? `<button class="link-red" id="btn-clear-hist" type="button">Clear history</button>` : ""}
      </div>
      ${list.length === 0 ? `
        <div class="empty-state">
          <strong>No chapters read yet.</strong>
          <span>Open any manga to start reading. Koma saves your exact chapter and page automatically.</span>
          <button class="pill-black" data-tab-jump="browse" type="button">Browse collection &rarr;</button>
        </div>
      ` : `
        <div class="manga-grid">
          ${list.map((h) => renderCardHtml(h.manga, `Continue · Ch. ${h.chapterNum} · p.${(h.pageIdx || 0) + 1}`)).join("")}
        </div>
      `}
    `;
  }

  function renderStoreBrandIcon(storeId) {
    const brands = {
      athenaeum: { bg: "#1d1c1a", fg: "#f8f4ea", txt: "A|S", size: 12, serif: true },
      stumpel: { bg: "#0d3b66", fg: "#ffffff", txt: "ST", size: 13 },
      libris: { bg: "#007a78", fg: "#ffffff", txt: "Lib", size: 11.5 },
      bruna: { bg: "#e30613", fg: "#ffffff", txt: "br", size: 14 },
      standaard: { bg: "#c8102e", fg: "#ffffff", txt: "SB", size: 13 },
      boekenwereld: { bg: "#334155", fg: "#ffffff", txt: "BW", size: 12 },
      amazon_nl: { bg: "#232f3e", fg: "#ff9900", txt: "a", size: 18, smile: true },
      blackwells: { bg: "#6d1a36", fg: "#f9eed7", txt: "B'", size: 14, serif: true },
      waterstones: { bg: "#0b3d3b", fg: "#ffffff", txt: "W", size: 16, serif: true },
      bol: { bg: "#0000a4", fg: "#ffffff", txt: "bol", size: 12 },
      scifier: { bg: "#4f46e5", fg: "#ffffff", txt: "SF", size: 13 },
      archonia: { bg: "#6d28d9", fg: "#ffffff", txt: "AR", size: 12.5 },
      abc: { bg: "#15803d", fg: "#ffffff", txt: "ABC", size: 10.5 },
      henk: { bg: "#b91c1c", fg: "#ffffff", txt: "HK", size: 13 },
      vinted: { bg: "#09b1ba", fg: "#ffffff", txt: "V", size: 16 },
      marktplaats: { bg: "#e96e25", fg: "#ffffff", txt: "MP", size: 12 },
      buyee: { bg: "#1e3a8a", fg: "#ffffff", txt: "JP", size: 12.5, dot: "#ef4444" },
    };
    const b = brands[storeId] || { bg: "#1b1b19", fg: "#ffffff", txt: "BK", size: 12 };
    const ff = b.serif ? "Georgia,serif" : "Inter,Segoe UI,sans-serif";
    return `
      <span class="store-logo-icon" title="${esc(storeId)}">
        <svg viewBox="0 0 36 36" xmlns="http://www.w3.org/2000/svg">
          <rect width="36" height="36" rx="9" fill="${b.bg}"/>
          <text x="18" y="${b.smile ? "20" : "22.5"}" text-anchor="middle" fill="${b.fg}" font-family="${ff}" font-weight="800" font-size="${b.size}">${b.txt}</text>
          ${b.smile ? `<path d="M9 24.5 Q18 29.5 27 24.5" stroke="#ff9900" stroke-width="2.2" stroke-linecap="round" fill="none"/>` : ""}
          ${b.dot ? `<circle cx="28" cy="8" r="3" fill="${b.dot}"/>` : ""}
        </svg>
      </span>
    `;
  }

  function groupChaptersByVolume(chapters) {
    const hasVolumes = chapters.some((c) => String(c.volume || "").trim().length > 0);
    if (!hasVolumes && chapters.length > 30) {
      const blocks = [];
      const chunkSize = 25;
      for (let i = 0; i < chapters.length; i += chunkSize) {
        const slice = chapters.slice(i, i + chunkSize).map((c, j) => ({ chapter: c, flatIdx: i + j }));
        const firstCh = slice[0]?.chapter?.chapter || String(i + 1);
        const lastCh = slice[slice.length - 1]?.chapter?.chapter || String(i + slice.length);
        blocks.push({
          key: `blk:${i}`,
          label: `Chapters ${firstCh} - ${lastCh}`,
          items: slice,
        });
      }
      return blocks;
    }
    const groups = [];
    const map = new Map();
    chapters.forEach((c, idx) => {
      const volRaw = String(c.volume || "").trim();
      const key = volRaw ? `vol:${volRaw}` : "vol:uncollected";
      if (!map.has(key)) {
        const g = {
          key,
          label: volRaw ? `Volume ${volRaw}` : "Latest / Uncollected Chapters",
          items: [],
        };
        map.set(key, g);
        groups.push(g);
      }
      map.get(key).items.push({ chapter: c, flatIdx: idx });
    });
    return groups;
  }

  function renderEditionStripHtml(editions, selectedEd, loading, attrPrefix, fallbackCover = "") {
    if (loading) {
      return `
        <div class="edition-strip-wrap">
          <div class="edition-strip-label"><span>Looking up print editions...</span></div>
        </div>
      `;
    }
    if (!Array.isArray(editions) || !editions.length) {
      return "";
    }
    return `
      <div class="edition-strip-wrap">
        <div class="edition-strip-label">
          <span>Print Editions (${editions.length})</span>
          <span style="text-transform:none;letter-spacing:0;font-weight:500;">Select a cover to compare stores</span>
        </div>
        <div class="edition-strip">
          ${editions.map((ed, idx) => {
            const active = selectedEd && selectedEd.isbn13 === ed.isbn13;
            const firstValid = fallbackCover || (editions.find((x) => x.coverUrl)?.coverUrl || "");
            const imgSrc = proxiedImg(ed.coverUrl || firstValid);
            const fbSrc = firstValid && firstValid !== ed.coverUrl ? proxiedImg(firstValid) : "";
            const volBadge = ed.volume ? `Vol. ${ed.volume}` : (ed.editionTag || "Print");
            return `
              <button class="edition-shelf-item ${active ? "active" : ""}" data-${attrPrefix}-ed-idx="${idx}" type="button">
                <div class="edition-cover-frame">
                  ${imgSrc ? `<img src="${esc(imgSrc)}" alt="${esc(ed.title)}" loading="lazy" data-fb="${esc(fbSrc)}" onerror="if(this.dataset.fb && this.src!==this.dataset.fb){this.src=this.dataset.fb;this.dataset.fb='';}else{this.style.display='none';this.nextElementSibling.style.display='flex';}" />` : ""}
                  <div class="edition-cover-fallback" style="display:${imgSrc ? "none" : "flex"};">
                    <span>${esc(volBadge)}</span>
                    <strong>${esc(ed.title)}</strong>
                  </div>
                </div>
                <div class="edition-caption">
                  <strong>${esc(ed.title)}</strong>
                  <small>${esc(ed.isbn13)}</small>
                </div>
              </button>
            `;
          }).join("")}
        </div>
      </div>
    `;
  }

  function renderMangaDetailView() {
    const m = openManga;
    const saved = isSaved(m.id);
    const hist = getHistoryForManga(m.id);
    const shelf = (appState.physicalShelf || {})[m.id] || null;
    const owned = shelf ? (shelf.ownedVols || 0) : 0;
    const isWish = Boolean(shelf && shelf.wishlist);
    const q = detailSearch.trim().toLowerCase();
    const visibleChapters = detailChapters.filter((c) => {
      if (detailHideDups && c.isDuplicate) return false;
      if (q && !`${c.chapter} ${c.title} ${c.group} ${c.volume}`.toLowerCase().includes(q)) return false;
      return true;
    });
    const volGroups = groupChaptersByVolume(visibleChapters);
    const resumeIdx = hist ? visibleChapters.findIndex((c) => c.id === hist.chapterId) : -1;
    const primaryIdx = resumeIdx >= 0 ? resumeIdx : 0;
    const lowestOffer = detailBuyOffers && Array.isArray(detailBuyOffers.offers)
      ? detailBuyOffers.offers.slice().sort((a, b) => {
          const pa = collectIncludeShip ? Number(a.totalPriceEur ?? a.estPriceEur) : Number(a.estPriceEur);
          const pb = collectIncludeShip ? Number(b.totalPriceEur ?? b.estPriceEur) : Number(b.estPriceEur);
          return pa - pb;
        })[0]
      : null;
    const lowestPriceVal = lowestOffer ? (collectIncludeShip ? Number(lowestOffer.totalPriceEur ?? lowestOffer.estPriceEur) : Number(lowestOffer.estPriceEur)) : null;
    const nearStores = (nearbyStoresData && Array.isArray(nearbyStoresData.stores)) ? nearbyStoresData.stores.slice(0, 6) : [];

    const kickerParts = [m.type || "Manga"];
    if (m.status) kickerParts.push(m.status);
    if (m.year) kickerParts.push(String(m.year));

    const bylineParts = [];
    if (m.author) bylineParts.push(`<b>${esc(m.author)}</b>`);
    if (m.rating) bylineParts.push(`<span class="rating-star">★ ${esc(m.rating)}</span>`);
    if (m.follows) bylineParts.push(`<span>${esc(formatFollows(m.follows))}</span>`);

    return `
      <div class="detail-back-row">
        <button class="text-action" id="btn-detail-back" type="button">&larr; Collection</button>
        <div style="display:flex;align-items:center;gap:20px;">
          <button class="text-action ${saved ? "active" : ""}" id="btn-detail-save" type="button">${saved ? "Saved" : "Save"}</button>
          <button class="text-action" id="btn-detail-md" type="button">MangaDex &#8599;</button>
        </div>
      </div>

      <section class="detail-hero">
        <div class="detail-cover">
          ${(m.coverLarge || m.coverThumb)
            ? `<img src="${esc(proxiedImg(m.coverLarge || m.coverThumb))}" alt="${esc(m.title)}" onerror="this.style.display='none';this.nextElementSibling.style.display='flex';" /><div class="cover-fallback" style="display:none;">${esc(m.title)}</div>`
            : `<div class="cover-fallback">${esc(m.title)}</div>`}
        </div>
        <div class="detail-meta">
          <div class="detail-kicker">${esc(kickerParts.join(" · "))}</div>
          <h1 class="detail-title">${esc(m.title)}</h1>
          ${bylineParts.length ? `<div class="detail-byline">${bylineParts.join("<span>·</span>")}</div>` : ""}
          <div class="detail-desc">${esc(m.description || "No synopsis available.")}</div>
          ${(m.genres || []).length ? `<div class="detail-genres-line">${esc(m.genres.join(" / "))}</div>` : ""}
          <div class="detail-actions">
            ${visibleChapters.length ? `
              <button class="btn-editorial-primary" id="btn-detail-read" data-read-idx="${primaryIdx}" type="button">
                ${resumeIdx >= 0 ? `Continue Ch. ${esc(hist.chapterNum)} &rarr;` : `Start reading Ch. ${esc(visibleChapters[primaryIdx].chapter || "1")} &rarr;`}
              </button>
            ` : ""}
            <button class="${visibleChapters.length ? "btn-editorial-outline" : "btn-editorial-primary"}" id="btn-jump-buy" type="button">
              Buy print${lowestPriceVal != null ? ` · €${lowestPriceVal.toFixed(2)}` : ""}
            </button>
            <button class="text-action" id="btn-shelf-plus-hero" type="button" style="margin-left:4px;">+ Own vol${owned > 0 ? ` (${owned})` : ""}</button>
          </div>
        </div>
      </section>

      <nav class="detail-tabs" aria-label="Manga sections">
        <button class="detail-tab-btn ${detailSubTab === "chapters" ? "active" : ""}" data-dsub="chapters" type="button">
          Chapters
          <span class="detail-tab-count">${detailLoading ? "..." : visibleChapters.length}</span>
        </button>
        <button class="detail-tab-btn ${detailSubTab === "buy" ? "active" : ""}" data-dsub="buy" type="button">
          Print Editions
          <span class="detail-tab-count">${detailBuyOffers ? (detailBuyOffers.offers || []).length : 17}</span>
        </button>
        <button class="detail-tab-btn ${detailSubTab === "shelf" ? "active" : ""}" data-dsub="shelf" type="button">
          Shelf &amp; Shops
          ${owned > 0 ? `<span class="detail-tab-count">${owned}</span>` : ""}
        </button>
      </nav>

      ${detailSubTab === "chapters" ? `
        <section class="chapters-card">
          <div class="chapters-head">
            <div style="font-size:13px;color:var(--muted);">
              ${detailChapterSource ? `${esc(detailChapterSource)}` : ""}${visibleChapters.length ? ` · ${visibleChapters.length} chapters` : ""}
            </div>
            <div style="display:flex;align-items:center;gap:16px;flex-wrap:wrap;">
              <input class="ch-inline-filter" id="inp-ch-search" type="text" value="${esc(detailSearch)}" placeholder="Filter chapter..." />
              <select class="ch-inline-select" id="sel-ch-lang">
                ${[
                  ["en", "English"],
                  ["all", "All languages"],
                  ["ja", "Japanese"],
                  ["ko", "Korean"],
                  ["es", "Spanish"],
                  ["fr", "French"],
                  ["pt-br", "Portuguese"],
                  ["de", "German"],
                ].map(([v, l]) => `<option value="${v}" ${detailLang === v ? "selected" : ""}>${l}</option>`).join("")}
              </select>
              <select class="ch-inline-select" id="sel-ch-order">
                <option value="asc" ${detailOrder === "asc" ? "selected" : ""}>Ch. 1 &rarr; Latest</option>
                <option value="desc" ${detailOrder === "desc" ? "selected" : ""}>Latest &rarr; Ch. 1</option>
              </select>
              <button class="text-action ${detailHideDups ? "active" : ""}" id="btn-ch-dedup" type="button" title="Hide duplicate uploads">${detailHideDups ? "Deduplicated" : "Show duplicates"}</button>
            </div>
          </div>

          ${detailLoading ? `
            <div class="empty-state" style="padding:40px 0;">Loading chapters...</div>
          ` : visibleChapters.length === 0 ? `
            <div class="empty-state" style="padding:40px 0;">
              <strong>No chapters found in "${esc(detailLang)}".</strong>
              <div class="chip-group" style="margin-top:8px;">
                <button class="btn-editorial-outline" id="btn-ch-all-langs" type="button">Check all languages</button>
                <button class="btn-editorial-primary" id="btn-empty-buy" type="button">Browse print editions &rarr;</button>
              </div>
            </div>
          ` : `
            ${volGroups.map((vg, vgIdx) => {
              const firstCh = vg.items[0]?.chapter?.chapter || "?";
              const lastCh = vg.items[vg.items.length - 1]?.chapter?.chapter || "?";
              const rangeLbl = firstCh === lastCh ? `Ch. ${firstCh}` : `Ch. ${firstCh} - ${lastCh}`;
              const allDl = vg.items.every(({ chapter: c }) => Boolean(offlineMap[c.id]));
              return `
                <div class="vol-section">
                  <div class="vol-head">
                    <h3>${esc(vg.label)}</h3>
                    <div style="display:flex;align-items:center;gap:14px;">
                      <span>${vg.items.length} · ${esc(rangeLbl)}</span>
                      <button class="text-action" style="font-size:11.5px;" data-dl-group="${vgIdx}" type="button">${allDl ? "✓ Saved offline" : "↓ Download all"}</button>
                    </div>
                  </div>
                  <div class="chapter-grid">
                    ${vg.items.map(({ chapter: c, flatIdx }) => {
                      const isRead = Boolean(appState.readChapters && appState.readChapters[c.id]);
                      const isCur = hist && hist.chapterId === c.id;
                      const isOff = Boolean(offlineMap[c.id]);
                      const isBusy = downloadingChapters.has(c.id);
                      const labelText = c.title || (c.group && c.group !== "WeebCentral HD" && c.group !== "MangaPill HD" ? c.group : `Chapter ${c.chapter || "?"}`);
                      return `
                        <div class="ch-row-wrap">
                          <button class="chapter-line ${isRead ? "read" : ""} ${isCur ? "current-ch" : ""}" data-open-ch-idx="${flatIdx}" type="button">
                            <span class="ch-line-left">
                              <span class="ch-num-plain">${esc(c.chapter || "?")}</span>
                              <span class="ch-title-text">${esc(labelText)}</span>
                            </span>
                            <span class="ch-right">
                              ${isCur ? `<span style="color:var(--red);">Reading</span>` : (isRead ? `<span>✓</span>` : "")}
                              <span>${isOff ? "Offline" : (c.source === "WeebCentral" || c.source === "MangaPill" ? "HD" : `${c.pages}p`)}</span>
                            </span>
                          </button>
                          <button class="ch-dl-btn ${isOff ? "done" : ""} ${isBusy ? "busy" : ""}" data-dl-ch-idx="${flatIdx}" type="button" title="${isOff ? "Saved offline" : "Download chapter for offline reading"}">${isBusy ? "…" : (isOff ? "✓" : "↓")}</button>
                        </div>
                      `;
                    }).join("")}
                  </div>
                </div>
              `;
            }).join("")}
          `}
        </section>
      ` : detailSubTab === "buy" ? `
        ${renderDetailCollectorCard(m)}
      ` : `
        <section class="collector-card">
          ${(() => {
            const norm = normalizeShelfItem(shelf || { id: m.id, title: m.title, cover: m.coverThumb || m.coverLarge || "", type: m.type || "Manga", ownedList: [], totalVols: 12, edition: "Paperback", wishlist: false });
            const nextMiss = norm.missingList[0] || null;
            return `
              <div style="padding-bottom:22px;border-bottom:1px solid #e4e1d7;margin-bottom:24px;">
                <div class="chapters-head" style="margin-bottom:8px;">
                  <div>
                    <strong style="font-size:17px;display:block;">Volume checklist</strong>
                    <span style="font-size:13px;color:var(--muted);">Click any volume to mark it owned.</span>
                  </div>
                  <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
                    <label style="display:inline-flex;align-items:center;gap:6px;font-size:12.5px;color:var(--muted);">
                      Series vols
                      <input class="vol-input" style="width:62px;height:32px;" id="inp-detail-total-vols" type="number" min="1" max="150" value="${norm.totalVols}" />
                    </label>
                    <button class="btn-editorial-outline" style="height:34px;padding:0 14px;font-size:12.5px;" id="btn-shelf-wish" type="button">${isWish ? "On wishlist" : "+ Wishlist"}</button>
                  </div>
                </div>
                <div class="vol-checklist">
                  ${Array.from({ length: norm.totalVols }, (_, i) => i + 1).map((v) => {
                    const has = norm.ownedList.includes(v);
                    return `<button class="vol-cell ${has ? "owned" : ""}" data-toggle-vol="${v}" type="button" title="${has ? `Vol. ${v} owned (click to unmark)` : `Mark Vol. ${v} owned`}">${v}${has ? " ✓" : ""}</button>`;
                  }).join("")}
                </div>
                <div class="vol-summary-bar">
                  <span>Owned <b>${norm.ownedVols} / ${norm.totalVols}</b> · ${norm.missingList.length ? `Missing ${norm.missingList.length} vol${norm.missingList.length === 1 ? "" : "s"} (~€${norm.estToFinishEur} to complete)` : "Complete set!"}</span>
                  ${nextMiss ? `<button class="text-action active" id="btn-buy-next-missing" data-missing-vol="${nextMiss}" type="button">Buy next missing (Vol. ${nextMiss}) &rarr;</button>` : ""}
                </div>
              </div>
            `;
          })()}

          <div class="chapters-head" style="margin-bottom:12px;">
            <strong style="font-size:15px;">Book &amp; comic shops near ${esc(appState.nearbyCity || "Amsterdam")}</strong>
            <button class="text-action active" id="btn-detail-all-stores" type="button">All ${nearbyStoresData ? nearbyStoresData.count : ""} shops &rarr;</button>
          </div>
          ${nearStores.length ? `
            <div class="store-grid">
              ${nearStores.map((st) => `
                <div class="store-card">
                  <div style="min-width:0;">
                    <strong style="font-size:14px;display:block;font-weight:600;">${esc(st.name)}</strong>
                    <small style="font-size:12px;color:var(--muted);">${st.distance_km} km · ${esc(st.address)}</small>
                  </div>
                  <div style="display:flex;gap:10px;flex-shrink:0;">
                    <button class="text-action" data-open-ext="${esc(st.mapsUrl)}" type="button">Maps &#8599;</button>
                    ${st.website ? `<button class="text-action" data-open-ext="${esc(st.website)}" type="button">Site &#8599;</button>` : ""}
                  </div>
                </div>
              `).join("")}
            </div>
          ` : `<div class="empty-state" style="padding:24px;">Loading nearby shops...</div>`}
        </section>
      `}
    `;
  }

  function findMangaById(id) {
    return (catalogData.items || []).find((x) => x.id === id)
      || (appState.saved && appState.saved[id])
      || ((appState.history || []).find((h) => h.manga && h.manga.id === id) || {}).manga
      || (cmdkResults || []).find((x) => x.id === id)
      || null;
  }

  function computeHaulPricing(o, qty) {
    const q = Math.max(1, Number(qty) || 1);
    const bookP = Number(o.estPriceEur || 0);
    const baseShip = Number(o.shippingEur ?? 0);
    const subtotal = Math.round(bookP * q * 100) / 100;
    if (q === 1) {
      return {
        qty: 1,
        subtotal,
        ship: baseShip,
        total: Number(o.totalPriceEur ?? (bookP + baseShip)),
        perVol: Number(o.totalPriceEur ?? (bookP + baseShip)),
      };
    }
    const sid = o.storeId || "";
    let ship = baseShip;
    if (sid === "blackwells") ship = 0;
    else if (["amazon_nl", "bol", "libris", "bruna"].includes(sid)) ship = subtotal >= 20 ? 0 : baseShip;
    else if (["athenaeum", "stumpel", "standaard", "boekenwereld"].includes(sid)) ship = subtotal >= 25 ? 0 : baseShip;
    else if (sid === "abc") ship = subtotal >= 35 ? 0 : baseShip;
    else if (sid === "henk") ship = subtotal >= 75 ? 0 : baseShip;
    else if (sid === "archonia") ship = subtotal >= 125 ? 0 : baseShip;
    else if (sid === "scifier") ship = 5.95; // Flat tracked UK->EU parcel across up to 5 volumes
    else if (sid === "waterstones") ship = Math.round((8.95 + (q - 1) * 1.5) * 100) / 100;
    else if (sid === "vinted") ship = q >= 3 ? 4.99 : baseShip;
    else if (sid === "marktplaats") ship = 6.95;
    else if (sid === "buyee") ship = Math.round((18.5 + (q - 1) * 4.5) * 100) / 100;
    const total = Math.round((subtotal + ship) * 100) / 100;
    const perVol = Math.round((total / q) * 100) / 100;
    return { qty: q, subtotal, ship, total, perVol };
  }

  function renderOffersListHtml(offersData, asc = true, loading = false, fallbackCover = "") {
    if (loading && (!offersData || !Array.isArray(offersData.offers) || !offersData.offers.length)) {
      return `<div class="empty-state" style="padding:32px 0;">Checking live bookstore prices...</div>`;
    }
    if (!offersData || !Array.isArray(offersData.offers) || !offersData.offers.length) {
      return `<div class="empty-state" style="padding:24px 0;">Select an edition to compare prices.</div>`;
    }
    const activeQty = offersData.edition === "boxset" ? 1 : collectHaulQty;
    const priceKey = (o) => {
      const h = computeHaulPricing(o, activeQty);
      return collectIncludeShip ? h.total : h.subtotal;
    };
    const sorted = offersData.offers.slice().sort((a, b) => asc ? (priceKey(a) - priceKey(b)) : (priceKey(b) - priceKey(a)));
    return `
      <div class="ledger-note">
        <span>${offersData.isbn13 ? `ISBN ${esc(offersData.isbn13)} · ` : ""}<span class="live-dot" style="vertical-align:middle;margin-right:4px;"></span>Live price · ${activeQty > 1 ? `${activeQty}-volume haul ` : ""}${collectIncludeShip ? "incl. NL/EU shipping" : "item only (pickup)"}</span>
        ${loading ? `<span style="color:var(--red-dark);font-weight:600;">Updating...</span>` : ""}
      </div>
      <div class="offer-ledger">
        ${sorted.map((o, idx) => {
          const thumbSrc = proxiedImg(o.coverUrl || offersData.coverUrl || fallbackCover);
          const isBest = asc && idx === 0;
          const h = computeHaulPricing(o, activeQty);
          const displayP = collectIncludeShip ? h.total : h.subtotal;
          const shipLine = h.ship <= 0.001
            ? `<span class="ledger-ship-break free">${activeQty > 1 ? `€${h.perVol.toFixed(2)}/vol · ` : ""}Free shipping</span>`
            : collectIncludeShip
              ? `<span class="ledger-ship-break">${activeQty > 1 ? `€${h.perVol.toFixed(2)}/vol · ` : `€${h.subtotal.toFixed(2)} `}+ €${h.ship.toFixed(2)} ship</span>`
              : `<span class="ledger-ship-break">+€${h.ship.toFixed(2)} ship${o.pickupFree ? " · €0 pickup" : ""}</span>`;
          return `
            <div class="ledger-row ${isBest ? "cheapest" : ""}">
              <div class="offer-media">
                ${thumbSrc ? `<img class="offer-book-thumb" src="${esc(thumbSrc)}" alt="${esc(offersData.title || "")}" loading="lazy" onerror="this.style.display='none';" />` : ""}
                ${renderStoreBrandIcon(o.storeId)}
              </div>
              <div class="ledger-store-meta">
                <div class="ledger-store-top">
                  <strong>${esc(o.store)}</strong>
                  <span class="ledger-region">${esc(o.region)}</span>
                  ${isBest ? `<span class="ledger-best-label">${activeQty > 1 ? `Best ${activeQty}-vol haul` : (collectIncludeShip ? "Lowest total" : "Lowest item")}</span>` : ""}
                </div>
                <span class="ledger-sub">${esc(o.shipping)}</span>
              </div>
              <div class="ledger-right">
                <div class="ledger-price-col" title="${o.priceLive ? "Verified live item price + NL/EU shipping" : "Estimated item price + NL/EU shipping"}">
                  <div class="ledger-price-top">
                    ${o.priceLive ? `<span class="live-dot"></span>` : ""}
                    <span class="ledger-price ${o.priceLive ? "" : "est"}">${o.priceLive ? "" : "~"}€${displayP.toFixed(2)}</span>
                  </div>
                  ${shipLine}
                </div>
                <button class="ledger-buy-btn" data-open-ext="${esc(o.url)}" type="button">${o.directProduct ? "Buy" : "View"} &rarr;</button>
              </div>
            </div>
          `;
        }).join("")}
      </div>
    `;
  }

  function renderDetailCollectorCard(m) {
    const fallbackCov = m.coverThumb || m.coverLarge || "";
    return `
      <section class="collector-card">
        <div class="toolbar" style="margin-bottom:20px;">
          <div class="chip-group">
            ${[
              ["single", "Single volume"],
              ["boxset", "Box set"],
              ["deluxe", "Deluxe / Omnibus"],
              ["limited", "Limited"],
            ].map(([ed, lbl]) => `
              <button class="chip ${detailBuyEdition === ed ? "on" : ""}" data-dbuy-ed="${ed}" type="button">${lbl}</button>
            `).join("")}
            ${detailBuyEdition === "single" ? `
              <label style="display:inline-flex;align-items:center;gap:6px;font-size:13px;font-weight:600;margin-left:4px;">
                Vol.
                <input class="vol-input" id="inp-dbuy-vol" type="number" min="1" max="150" value="${detailBuyVol}" />
              </label>
            ` : ""}
          </div>
          <div style="display:flex;align-items:center;gap:14px;flex-wrap:wrap;">
            ${detailBuyEdition !== "boxset" ? `
              <span style="display:inline-flex;align-items:center;gap:4px;font-size:12px;color:var(--muted);">
                Haul:
                ${[1, 3, 5].map((q) => `<button class="text-action ${collectHaulQty === q ? "active" : ""}" style="padding:2px 5px;" data-haul-qty="${q}" type="button">${q}v</button>`).join("")}
              </span>
            ` : ""}
            <button class="text-action ${collectIncludeShip ? "active" : ""}" id="btn-toggle-ship" type="button">${collectIncludeShip ? "Incl. shipping" : "Item only (pickup)"}</button>
            <button class="text-action" id="btn-dbuy-sort" type="button">${detailBuyAsc ? "Price: Low &rarr; High" : "Price: High &rarr; Low"}</button>
          </div>
        </div>

        ${renderEditionStripHtml(detailEditions, detailSelectedEdition, detailEditionsLoading, "detail", fallbackCov)}
        ${renderOffersListHtml(detailBuyOffers, detailBuyAsc, detailBuyLoading, fallbackCov)}
      </section>
    `;
  }

  function renderCollectorView() {
    const shelfItems = Object.values(appState.physicalShelf || {}).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    const totalVols = shelfItems.reduce((s, x) => s + (x.ownedVols || 0), 0);
    const totalVal = shelfItems.reduce((s, x) => s + (x.estValueEur || 0), 0);
    const wishCount = shelfItems.filter((x) => x.wishlist).length;

    return `
      <div class="col-bar" style="margin-bottom:20px;">
        <h2 class="col-h2">Print editions</h2>
        <div class="detail-tabs" style="margin-bottom:0;border-bottom:none;gap:22px;">
          <button class="detail-tab-btn ${collectTab === "prices" ? "active" : ""}" data-ctab="prices" type="button">Bookstores</button>
          <button class="detail-tab-btn ${collectTab === "stores" ? "active" : ""}" data-ctab="stores" type="button">Nearby shops</button>
          <button class="detail-tab-btn ${collectTab === "shelf" ? "active" : ""}" data-ctab="shelf" type="button">Shelf <span class="detail-tab-count">${totalVols}</span></button>
        </div>
      </div>

      ${collectTab === "prices" ? `
        <section class="collector-card">
          <div class="toolbar" style="margin-bottom:14px;">
            <div class="search-pill" style="width:320px;">
              <input id="inp-collect-q" type="text" value="${esc(collectQuery)}" placeholder="Search manga (e.g. Kagurabachi, Berserk, Vagabond)..." />
            </div>
            <div class="chip-group">
              ${[
                ["single", "Single Vol"],
                ["boxset", "Box Set / Full Collection"],
                ["deluxe", "Deluxe / Omnibus"],
                ["limited", "Limited / Collector's"],
              ].map(([ed, lbl]) => `
                <button class="chip ${collectEdition === ed ? "on" : ""}" data-ced="${ed}" type="button">${lbl}</button>
              `).join("")}
              ${collectEdition === "single" ? `
                <label style="display:inline-flex;align-items:center;gap:6px;font-size:13px;font-weight:600;">
                  Vol.
                  <input class="vol-input" id="inp-collect-vol" type="number" min="1" max="150" value="${collectVol}" />
                </label>
              ` : ""}
              <button class="pill-black" style="height:36px;padding:0 18px;font-size:13px;" id="btn-collect-go" type="button">Compare</button>
              ${collectEdition !== "boxset" ? [1, 3, 5].map((q) => `<button class="chip ${collectHaulQty === q ? "on" : ""}" data-haul-qty="${q}" type="button">${q}v</button>`).join("") : ""}
              <button class="chip ${collectIncludeShip ? "on" : ""}" id="btn-toggle-ship-standalone" type="button">${collectIncludeShip ? "Incl. shipping" : "Item only"}</button>
              <button class="chip" id="btn-collect-sort" type="button">${collectPriceAsc ? "Low &rarr; High" : "High &rarr; Low"}</button>
            </div>
          </div>
          ${renderEditionStripHtml(collectEditions, collectSelectedEdition, collectEditionsLoading, "collect", "")}
          ${renderOffersListHtml(collectOffersData, collectPriceAsc, collectOffersLoading, "")}
        </section>
      ` : collectTab === "stores" ? `
        <section class="collector-card">
          <div class="toolbar" style="margin-bottom:14px;">
            <div class="chip-group">
              <div class="search-pill" style="width:240px;">
                <input id="inp-near-city" type="text" value="${esc(appState.nearbyCity || "Amsterdam")}" placeholder="Any city worldwide..." />
              </div>
              <select class="tool-select" id="sel-near-rad">
                ${[5, 10, 25, 50].map((r) => `<option value="${r}" ${Number(appState.nearbyRadiusKm || 10) === r ? "selected" : ""}>Within ${r} km</option>`).join("")}
              </select>
              <button class="pill-black" style="height:36px;padding:0 18px;font-size:13px;" id="btn-near-go" type="button">${nearbyStoresLoading ? "Scanning..." : "Find Manga Shops"}</button>
            </div>
            <div class="chip-group">
              ${["Amsterdam", "Haarlem", "Rotterdam", "Utrecht", "Den Haag", "Tokyo"].map((c) => `
                <button class="chip ${(appState.nearbyCity || "").toLowerCase() === c.toLowerCase() ? "on" : ""}" data-quick-city="${c}" type="button">${c}</button>
              `).join("")}
            </div>
          </div>
          ${nearbyStoresLoading ? `
            <div class="empty-state" style="padding:32px;"><strong>Scanning OpenStreetMap &amp; specialist comic/manga stores near ${esc(appState.nearbyCity)}...</strong></div>
          ` : nearbyStoresData && (nearbyStoresData.stores || []).length ? `
            <div style="font-size:13px;color:var(--muted);margin-bottom:14px;">Found <strong>${nearbyStoresData.count}</strong> physical comic, manga &amp; book stores within ${nearbyStoresData.radius_km} km of ${esc(nearbyStoresData.city)}</div>
            <div class="store-grid">
              ${nearbyStoresData.stores.map((st) => `
                <div class="store-card ${st.specialist ? "spec" : ""}">
                  <div style="min-width:0;">
                    <strong style="font-size:14px;display:block;">${esc(st.name)}</strong>
                    <small style="font-size:12px;color:var(--muted);">${esc(st.category)} · ${st.distance_km} km</small>
                    <small style="font-size:11.5px;color:var(--muted);display:block;margin-top:2px;">${esc(st.address)}</small>
                  </div>
                  <div class="chip-group">
                    <button class="btn-xs dark" data-open-ext="${esc(st.mapsUrl)}" type="button">Maps &rarr;</button>
                    ${st.website ? `<button class="btn-xs" data-open-ext="${esc(st.website)}" type="button">Website</button>` : ""}
                  </div>
                </div>
              `).join("")}
            </div>
          ` : `<div class="empty-state" style="padding:32px;">Enter any city and click Find Manga Shops to locate nearby physical stores.</div>`}
        </section>
      ` : `
        <div class="shelf-kpis">
          <div class="shelf-kpi"><small>Physical Volumes Owned</small><strong>${totalVols} vols</strong></div>
          <div class="shelf-kpi"><small>Est. Collector Shelf Value</small><strong>€${totalVal.toLocaleString("en-US")}</strong></div>
          <div class="shelf-kpi"><small>Physical Wishlist</small><strong>${wishCount} titles</strong></div>
        </div>
        ${shelfItems.length === 0 ? `
          <div class="empty-state">
            <strong>Your physical collector shelf is empty.</strong>
            <span>Open any manga and click "+ Own Vol" or "+ Physical Wishlist" to track your physical collection and value.</span>
          </div>
        ` : `
          <div class="offer-ledger">
            ${shelfItems.map((raw) => {
              const it = normalizeShelfItem(raw);
              const nextMiss = it.missingList[0] || 1;
              return `
                <div style="padding:16px 4px;border-bottom:1px solid #e7e4dc;">
                  <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
                    <div style="display:flex;align-items:center;gap:12px;min-width:220px;flex:1;">
                      ${it.cover ? `<img class="offer-book-thumb" src="${esc(proxiedImg(it.cover))}" alt="" onerror="this.style.display='none';" />` : ""}
                      <div>
                        <strong style="font-size:15px;display:block;">${esc(it.title)}</strong>
                        <small style="font-size:12px;color:var(--muted);">${esc(it.type)} · ${it.ownedVols}/${it.totalVols} vols (${esc(it.edition)}) · Value ~€${it.estValueEur}${it.missingList.length ? ` · ~€${it.estToFinishEur} to finish` : " · Complete!"}</small>
                      </div>
                    </div>
                    <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
                      <select class="ch-inline-select" style="font-size:12px;" data-shelf-ed="${esc(it.id)}">
                        ${["Paperback", "Deluxe", "Box Set", "Limited"].map((e) => `<option value="${e}" ${it.edition === e ? "selected" : ""}>${e}</option>`).join("")}
                      </select>
                      <button class="ledger-buy-btn" data-shelf-buy-vol="${esc(it.title)}||${nextMiss}" type="button">Buy Vol. ${nextMiss} &rarr;</button>
                    </div>
                  </div>
                  <div class="vol-checklist" style="margin:10px 0 2px;">
                    ${Array.from({ length: Math.min(it.totalVols, 40) }, (_, i) => i + 1).map((v) => {
                      const has = it.ownedList.includes(v);
                      return `<button class="vol-cell ${has ? "owned" : ""}" style="min-width:32px;height:28px;font-size:11px;" data-shelf-toggle-vol="${esc(it.id)}||${v}" type="button">${v}</button>`;
                    }).join("")}
                    <button class="vol-cell" style="min-width:32px;height:28px;font-size:11px;" data-shelf-grow="${esc(it.id)}" type="button" title="Add 5 more volume slots">+5</button>
                  </div>
                </div>
              `;
            }).join("")}
          </div>
        `}
      `}
    `;
  }

  function renderUpcomingView() {
    const watchList = Object.values(appState.upcomingWatchlist || {}).sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0));
    const isPreorders = upKind === "preorders";
    const list = upKind === "watchlist" ? watchList : (isPreorders ? (preorderData.items || []) : (upData.items || []));
    const isMangaMode = upKind === "manga" || upKind === "new_manga";
    const loadingNow = isPreorders ? preorderLoading : upLoading;

    return `
      <div class="col-bar">
        <h2 class="col-h2">Upcoming</h2>
        <div class="chip-group">
          ${[
            ["anime", "Upcoming Anime"],
            ["airing", "Airing Now"],
            ["manga", "Upcoming Manga / Manhwa"],
            ["new_manga", "Trending New Manga"],
            ["preorders", "Print Pre-Orders"],
            ["watchlist", `My Watchlist (${watchList.length})`],
          ].map(([k, l]) => `
            <button class="chip ${upKind === k ? "on" : ""}" data-up-kind="${k}" type="button">${l}</button>
          `).join("")}
        </div>
      </div>

      ${isPreorders ? `
        <div class="toolbar">
          <div class="chip-group">
            ${[
              ["all", "New English Volumes"],
              ["deluxe", "Deluxe & Hardcovers"],
              ["boxset", "Box Sets & Collections"],
            ].map(([f, l]) => `<button class="chip ${preorderFilter === f ? "on" : ""}" data-pre-filter="${f}" type="button">${l}</button>`).join("")}
          </div>
          <span style="font-size:12.5px;color:var(--muted);">Direct ISBN pre-order links across 17 NL &amp; EU bookstores</span>
        </div>
      ` : upKind !== "watchlist" ? `
        <div class="toolbar">
          <div class="chip-group">
            ${isMangaMode ? [
              ["all", "All Origins"],
              ["manga", "Manga (JP)"],
              ["manhwa", "Manhwa (KR)"],
              ["manhua", "Manhua (CN)"],
            ].map(([o, l]) => `<button class="chip ${upOrigin === o ? "on" : ""}" data-up-origin="${o}" type="button">${l}</button>`).join("") : `
              <span style="font-size:13px;color:var(--muted);">${upKind === "airing" ? "Currently airing seasonal anime with live episode countdowns" : "Most anticipated upcoming anime seasons & movies"}</span>
            `}
          </div>
          <select class="tool-select" id="sel-up-sort">
            <option value="popular" ${upSort === "popular" ? "selected" : ""}>Most Anticipated</option>
            <option value="trending" ${upSort === "trending" ? "selected" : ""}>Trending Hype</option>
            <option value="date" ${upSort === "date" ? "selected" : ""}>Soonest Release Date</option>
            <option value="score" ${upSort === "score" ? "selected" : ""}>Highest Rated</option>
          </select>
        </div>
      ` : ""}

      ${upError && !isPreorders ? `
        <div class="empty-state"><strong>${esc(upError)}</strong><button class="pill-black" id="btn-up-retry" type="button">Retry</button></div>
      ` : loadingNow ? `
        <div class="upcoming-grid">
          ${Array.from({ length: 12 }).map(() => `
            <div><div class="skeleton-cover"></div><div class="skeleton-line"></div><div class="skeleton-line short"></div></div>
          `).join("")}
        </div>
      ` : list.length === 0 ? `
        <div class="empty-state">
          <strong>${upKind === "watchlist" ? "Your upcoming watchlist is empty." : "No releases found for that filter."}</strong>
          <span>${isPreorders ? "Try switching between New English Volumes, Deluxe Hardcovers, and Box Sets." : "Click the bookmark icon on any upcoming title to track it here."}</span>
        </div>
      ` : `
        <div class="upcoming-grid">
          ${list.map((it, idx) => {
            const watched = Boolean(appState.upcomingWatchlist && appState.upcomingWatchlist[it.id]);
            const badgeText = it.nextAiring || it.releaseDate || "TBA";
            return `
              <article class="up-card">
                <div class="up-cover">
                  <button class="save-btn ${watched ? "yes" : ""}" data-up-watch="${esc(it.id)}" type="button" title="${watched ? "In Watchlist" : "Add to Watchlist"}">
                    <svg viewBox="0 0 24 24" fill="${watched ? "currentColor" : "none"}" stroke="currentColor" stroke-width="2"><path d="M6 3h12a1 1 0 0 1 1 1v17l-7-4.5L5 21V4a1 1 0 0 1 1-1z"/></svg>
                  </button>
                  ${it.cover ? `<img src="${esc(proxiedImg(it.cover))}" alt="${esc(it.title)}" loading="lazy" onerror="this.style.display='none';this.nextElementSibling.style.display='flex';" /><div class="cover-fallback" style="display:none;">${esc(it.title)}</div>` : `<div class="cover-fallback">${esc(it.title)}</div>`}
                  <span class="up-date-pill ${it.nextAiring ? "airing" : ""}">${esc(badgeText)}</span>
                </div>
                <div class="up-body">
                  <div class="up-title">${esc(it.title)}</div>
                  <div class="up-meta">${esc(it.typeLabel)}${it.publisher ? ` · ${esc(it.publisher)}` : (it.studio ? ` · ${esc(it.studio)}` : "")}${it.isbn13 ? ` · ${esc(it.isbn13)}` : ""}${it.popularity ? ` · ${Number(it.popularity).toLocaleString("en-US")} hype` : ""}${it.score ? ` · ★ ${it.score}%` : ""}</div>
                  ${it.description ? `<div class="up-desc">${esc(it.description)}</div>` : ""}
                  <div class="up-actions">
                    ${isPreorders ? `<button class="btn-xs dark" data-pre-buy-idx="${idx}" type="button">Pre-Order (17 Stores) &rarr;</button>` : `
                      ${it.trailerUrl ? `<button class="btn-xs red" data-open-ext="${esc(it.trailerUrl)}" type="button">Trailer &rarr;</button>` : ""}
                      ${it.mediaType === "MANGA" ? `<button class="btn-xs dark" data-up-read="${esc(it.title)}" type="button">Find in Reader</button>` : ""}
                      <button class="btn-xs" data-up-buy="${esc(it.title)}" type="button">Preorder / Buy</button>
                      ${it.siteUrl ? `<button class="btn-xs" data-open-ext="${esc(it.siteUrl)}" type="button">AniList</button>` : ""}
                    `}
                  </div>
                </div>
              </article>
            `;
          }).join("")}
        </div>
        ${upKind !== "watchlist" && !isPreorders ? `
          <div class="pager">
            <button class="chip" id="btn-up-prev" type="button" ${upPage > 1 ? "" : "disabled"}>&larr; Prev</button>
            <span class="pager-info">Page ${upPage}</span>
            <button class="chip" id="btn-up-next" type="button" ${upData.hasNext ? "" : "disabled"}>Next &rarr;</button>
          </div>
        ` : ""}
      `}
    `;
  }

  function renderMain() {
    const stage = document.getElementById("main-stage");
    if (!stage) return;
    if (openManga) {
      stage.innerHTML = renderMangaDetailView();
    } else if (activeTab === "upcoming") {
      stage.innerHTML = renderUpcomingView();
    } else if (activeTab === "collect") {
      stage.innerHTML = renderCollectorView();
    } else if (activeTab === "saved") {
      stage.innerHTML = renderSavedView();
    } else if (activeTab === "history") {
      stage.innerHTML = renderHistoryView();
    } else {
      stage.innerHTML = renderBrowseView();
    }
    bindStageEvents(stage);
  }

  function bindStageEvents(stage) {
    stage.querySelectorAll("[data-save-id]").forEach((b) => b.addEventListener("click", (e) => {
      e.stopPropagation();
      const m = findMangaById(b.dataset.saveId);
      if (m) toggleSave(m);
    }));
    stage.querySelectorAll("[data-open-manga]").forEach((b) => b.addEventListener("click", () => {
      const m = findMangaById(b.dataset.openManga);
      if (m) openMangaDetail(m);
    }));
    stage.querySelectorAll("[data-tab-jump]").forEach((b) => b.addEventListener("click", () => {
      openManga = null;
      activeTab = b.dataset.tabJump;
      updateNavActive();
      pushNav();
      renderMain();
    }));

    // Hero buttons
    document.getElementById("btn-hero-start")?.addEventListener("click", () => {
      const first = (catalogData.items || [])[0];
      if (first) openMangaDetail(first);
    });
    document.getElementById("btn-hero-continue")?.addEventListener("click", async () => {
      const last = (appState.history || [])[0];
      if (!last || !last.manga) return;
      await openMangaDetail(last.manga);
      const visible = detailChapters.filter((c) => !detailHideDups || !c.isDuplicate);
      const idx = visible.findIndex((c) => c.id === last.chapterId);
      if (idx >= 0) openChapterReader(last.manga, visible, idx, last.pageIdx || 0);
    });
    document.getElementById("btn-hero-random")?.addEventListener("click", () => {
      const list = catalogData.items || [];
      if (!list.length) return;
      const pick = list[Math.floor(Math.random() * list.length)];
      if (pick) openMangaDetail(pick);
    });

    // Browse filters
    const inpSearch = document.getElementById("inp-search");
    if (inpSearch) {
      inpSearch.addEventListener("input", () => {
        filters.query = inpSearch.value;
        clearTimeout(searchDebounce);
        searchDebounce = setTimeout(() => loadCatalog(true), 280);
      });
    }
    document.getElementById("btn-clear-search")?.addEventListener("click", () => {
      filters.query = "";
      loadCatalog(true);
    });
    stage.querySelectorAll("[data-origin]").forEach((b) => b.addEventListener("click", () => {
      filters.origin = b.dataset.origin;
      loadCatalog(true);
    }));
    document.getElementById("btn-genre-toggle")?.addEventListener("click", (e) => {
      e.stopPropagation();
      genrePopoverOpen = !genrePopoverOpen;
      renderMain();
    });
    document.getElementById("chk-match-all")?.addEventListener("change", (e) => {
      filters.matchAllGenres = e.target.checked;
      if (filters.genres.length) loadCatalog(true);
    });
    document.getElementById("btn-clear-genres")?.addEventListener("click", () => {
      filters.genres = [];
      loadCatalog(true);
    });
    stage.querySelectorAll("[data-genre]").forEach((chk) => chk.addEventListener("change", () => {
      const g = chk.dataset.genre;
      if (chk.checked) {
        if (!filters.genres.includes(g)) filters.genres.push(g);
      } else {
        filters.genres = filters.genres.filter((x) => x !== g);
      }
      loadCatalog(true);
    }));
    document.getElementById("sel-lang")?.addEventListener("change", (e) => {
      filters.language = e.target.value;
      loadCatalog(true);
    });
    document.getElementById("sel-status")?.addEventListener("change", (e) => {
      filters.status = e.target.value;
      loadCatalog(true);
    });
    document.getElementById("sel-sort")?.addEventListener("change", (e) => {
      filters.sort = e.target.value;
      loadCatalog(true);
    });
    document.getElementById("btn-retry-cat")?.addEventListener("click", () => loadCatalog(false));
    document.getElementById("btn-reset-filters")?.addEventListener("click", () => {
      filters = { query: "", origin: "all", genres: [], matchAllGenres: false, language: "all", status: "all", sort: "popular", offset: 0, limit: 36 };
      loadCatalog(true);
    });
    document.getElementById("btn-prev-page")?.addEventListener("click", () => {
      filters.offset = Math.max(0, filters.offset - filters.limit);
      loadCatalog(false);
      document.getElementById("home")?.scrollTo({ top: 320, behavior: "smooth" });
    });
    document.getElementById("btn-next-page")?.addEventListener("click", () => {
      filters.offset += filters.limit;
      loadCatalog(false);
      document.getElementById("home")?.scrollTo({ top: 320, behavior: "smooth" });
    });
    document.getElementById("btn-clear-hist")?.addEventListener("click", () => {
      appState.history = [];
      persistState();
      updateNavCounts();
      renderMain();
      showToast("Cleared reading history");
    });

    // Detail view events
    document.getElementById("btn-detail-back")?.addEventListener("click", () => {
      openManga = null;
      updateNavActive();
      pushNav();
      renderMain();
    });
    document.getElementById("btn-detail-save")?.addEventListener("click", () => toggleSave(openManga));
    document.getElementById("btn-detail-md")?.addEventListener("click", () => {
      if (openManga) openExternal(`https://mangadex.org/title/${openManga.id}`);
    });
    const visibleCh = detailChapters.filter((c) => {
      if (detailHideDups && c.isDuplicate) return false;
      const q = detailSearch.trim().toLowerCase();
      if (q && !`${c.chapter} ${c.title} ${c.group} ${c.volume}`.toLowerCase().includes(q)) return false;
      return true;
    });
    document.getElementById("btn-detail-read")?.addEventListener("click", (e) => {
      const idx = Number(e.currentTarget.dataset.readIdx) || 0;
      const hist = getHistoryForManga(openManga.id);
      const startP = hist && visibleCh[idx] && hist.chapterId === visibleCh[idx].id ? (hist.pageIdx || 0) : 0;
      openChapterReader(openManga, visibleCh, idx, startP);
    });
    stage.querySelectorAll("[data-dsub]").forEach((b) => b.addEventListener("click", () => {
      detailSubTab = b.dataset.dsub;
      if (detailSubTab === "buy" && !detailBuyOffers && !detailBuyLoading) {
        loadDetailBuyOffers();
      } else {
        renderMain();
      }
    }));
    document.getElementById("btn-jump-buy")?.addEventListener("click", () => {
      detailSubTab = "buy";
      if (!detailBuyOffers && !detailBuyLoading) loadDetailBuyOffers();
      else renderMain();
    });
    document.getElementById("btn-empty-buy")?.addEventListener("click", () => {
      detailSubTab = "buy";
      if (!detailBuyOffers && !detailBuyLoading) loadDetailBuyOffers();
      else renderMain();
    });
    document.getElementById("btn-shelf-plus-hero")?.addEventListener("click", () => openManga && updateShelfItem(openManga, 1));
    stage.querySelectorAll("[data-open-ch-idx]").forEach((b) => b.addEventListener("click", () => {
      const idx = Number(b.dataset.openChIdx);
      openChapterReader(openManga, visibleCh, idx, 0);
    }));
    stage.querySelectorAll("[data-dl-ch-idx]").forEach((b) => b.addEventListener("click", (e) => {
      e.stopPropagation();
      const ch = visibleCh[Number(b.dataset.dlChIdx)];
      if (openManga && ch) triggerDownloadChapter(openManga, ch);
    }));
    const volGroupsNow = groupChaptersByVolume(visibleCh);
    stage.querySelectorAll("[data-dl-group]").forEach((b) => b.addEventListener("click", () => {
      const vg = volGroupsNow[Number(b.dataset.dlGroup)];
      if (openManga && vg) triggerDownloadGroup(openManga, vg.items.map((x) => x.chapter));
    }));
    stage.querySelectorAll("[data-toggle-vol]").forEach((b) => b.addEventListener("click", () => {
      if (openManga) toggleShelfVolume(openManga, Number(b.dataset.toggleVol));
    }));
    document.getElementById("inp-detail-total-vols")?.addEventListener("change", (e) => {
      if (openManga) setShelfTotalVols(openManga, Number(e.target.value));
    });
    document.getElementById("btn-buy-next-missing")?.addEventListener("click", (e) => {
      const v = Number(e.currentTarget.dataset.missingVol) || 1;
      detailSubTab = "buy";
      detailBuyEdition = "single";
      detailBuyVol = v;
      loadDetailBuyOffers();
    });

    // Saved Library Sub-tabs (Library | Updates | Offline)
    stage.querySelectorAll("[data-saved-tab]").forEach((b) => b.addEventListener("click", () => {
      savedSubTab = b.dataset.savedTab;
      if (savedSubTab === "updates" && !savedUpdates.length && !savedUpdatesLoading) {
        runSavedUpdatesCheck();
      } else if (savedSubTab === "offline") {
        refreshOfflineDownloads();
        renderMain();
      } else {
        renderMain();
      }
    }));
    document.getElementById("btn-check-updates")?.addEventListener("click", () => runSavedUpdatesCheck());
    stage.querySelectorAll("[data-read-update-idx]").forEach((b) => b.addEventListener("click", () => {
      const u = savedUpdates[Number(b.dataset.readUpdateIdx)];
      const m = u && (appState.saved || {})[u.mangaId];
      if (m && u.latestChapter) {
        openChapterReader(m, [u.latestChapter], 0, 0);
      }
    }));
    document.getElementById("btn-refresh-offline")?.addEventListener("click", () => refreshOfflineDownloads());
    stage.querySelectorAll("[data-read-offline-idx]").forEach((b) => b.addEventListener("click", () => {
      const dl = offlineDownloads[Number(b.dataset.readOfflineIdx)];
      if (!dl) return;
      const mangaObj = findMangaById(dl.mangaId) || {
        id: dl.mangaId,
        title: dl.mangaTitle,
        coverThumb: dl.mangaCover,
        type: "Manga",
      };
      const chObj = {
        id: dl.chapterId,
        chapter: dl.chapterNum,
        title: "",
        pages: dl.pageCount || 1,
        language: "en",
        group: "Offline",
      };
      openChapterReader(mangaObj, [chObj], 0, 0);
    }));
    stage.querySelectorAll("[data-del-offline]").forEach((b) => b.addEventListener("click", async () => {
      const cid = b.dataset.delOffline;
      try {
        await apiDeleteDownload(cid);
        await refreshOfflineDownloads();
        showToast("Removed offline chapter");
      } catch (_) {}
    }));
    document.getElementById("inp-ch-search")?.addEventListener("input", (e) => {
      detailSearch = e.target.value;
      renderMain();
      const el = document.getElementById("inp-ch-search");
      if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
    });
    document.getElementById("sel-ch-lang")?.addEventListener("change", (e) => {
      detailLang = e.target.value;
      if (detailLang !== "all") { appState.preferredLang = detailLang; persistState(); }
      loadDetailChapters(openManga);
    });
    document.getElementById("sel-ch-order")?.addEventListener("change", (e) => {
      detailOrder = e.target.value;
      loadDetailChapters(openManga);
    });
    document.getElementById("btn-ch-dedup")?.addEventListener("click", () => {
      detailHideDups = !detailHideDups;
      renderMain();
    });
    document.getElementById("btn-ch-all-langs")?.addEventListener("click", () => {
      detailLang = "all";
      loadDetailChapters(openManga);
    });

    // External links across Collector & Upcoming
    stage.querySelectorAll("[data-open-ext]").forEach((b) => b.addEventListener("click", (e) => {
      e.stopPropagation();
      openExternal(b.dataset.openExt);
    }));

    // Detail Physical Buy Panel events
    stage.querySelectorAll("[data-dbuy-ed]").forEach((b) => b.addEventListener("click", () => {
      detailBuyEdition = b.dataset.dbuyEd;
      loadDetailBuyOffers();
    }));
    stage.querySelectorAll("[data-detail-ed-idx]").forEach((b) => b.addEventListener("click", () => {
      const ed = detailEditions[Number(b.dataset.detailEdIdx)];
      if (ed) loadDetailBuyOffers(ed);
    }));
    document.getElementById("inp-dbuy-vol")?.addEventListener("change", (e) => {
      detailBuyVol = Math.max(1, Number(e.target.value) || 1);
      const match = detailEditions.find((ed) => Number(ed.volume) === detailBuyVol);
      loadDetailBuyOffers(match || null);
    });
    document.getElementById("btn-dbuy-sort")?.addEventListener("click", () => {
      detailBuyAsc = !detailBuyAsc;
      renderMain();
    });
    document.getElementById("btn-toggle-ship")?.addEventListener("click", () => {
      collectIncludeShip = !collectIncludeShip;
      renderMain();
    });
    document.getElementById("btn-toggle-ship-standalone")?.addEventListener("click", () => {
      collectIncludeShip = !collectIncludeShip;
      renderMain();
    });
    stage.querySelectorAll("[data-haul-qty]").forEach((b) => b.addEventListener("click", () => {
      collectHaulQty = Number(b.dataset.haulQty) || 1;
      renderMain();
    }));
    document.getElementById("btn-shelf-plus")?.addEventListener("click", () => openManga && updateShelfItem(openManga, 1));
    document.getElementById("btn-shelf-minus")?.addEventListener("click", () => openManga && updateShelfItem(openManga, -1));
    document.getElementById("btn-shelf-wish")?.addEventListener("click", () => openManga && togglePhysicalWishlist(openManga));
    document.getElementById("btn-detail-all-stores")?.addEventListener("click", () => {
      openManga = null;
      activeTab = "collect";
      collectTab = "stores";
      updateNavActive();
      pushNav();
      renderMain();
    });

    // Standalone Collect Tab events
    stage.querySelectorAll("[data-ctab]").forEach((b) => b.addEventListener("click", () => {
      collectTab = b.dataset.ctab;
      if (collectTab === "prices" && !collectOffersData && !collectOffersLoading) loadCollectorOffersForStandalone();
      else if (collectTab === "stores" && !nearbyStoresData) loadNearbyMangaStores(appState.nearbyCity || "Amsterdam", appState.nearbyRadiusKm || 10);
      else renderMain();
    }));
    stage.querySelectorAll("[data-ced]").forEach((b) => b.addEventListener("click", () => {
      collectEdition = b.dataset.ced;
      loadCollectorOffersForStandalone();
    }));
    stage.querySelectorAll("[data-collect-ed-idx]").forEach((b) => b.addEventListener("click", () => {
      const ed = collectEditions[Number(b.dataset.collectEdIdx)];
      if (ed) loadCollectorOffersForStandalone(ed);
    }));
    document.getElementById("btn-collect-go")?.addEventListener("click", () => {
      const qEl = document.getElementById("inp-collect-q");
      const vEl = document.getElementById("inp-collect-vol");
      if (qEl) collectQuery = qEl.value.trim() || "Kagurabachi";
      if (vEl) collectVol = Math.max(1, Number(vEl.value) || 1);
      loadCollectorOffersForStandalone();
    });
    document.getElementById("inp-collect-q")?.addEventListener("keydown", (e) => {
      if (e.key === "Enter") document.getElementById("btn-collect-go")?.click();
    });
    document.getElementById("btn-collect-sort")?.addEventListener("click", () => {
      collectPriceAsc = !collectPriceAsc;
      renderMain();
    });
    document.getElementById("btn-near-go")?.addEventListener("click", () => {
      const c = document.getElementById("inp-near-city")?.value.trim() || "Amsterdam";
      const r = Number(document.getElementById("sel-near-rad")?.value || 10);
      loadNearbyMangaStores(c, r);
    });
    document.getElementById("inp-near-city")?.addEventListener("keydown", (e) => {
      if (e.key === "Enter") document.getElementById("btn-near-go")?.click();
    });
    stage.querySelectorAll("[data-quick-city]").forEach((b) => b.addEventListener("click", () => {
      loadNearbyMangaStores(b.dataset.quickCity, appState.nearbyRadiusKm || 10);
    }));
    stage.querySelectorAll("[data-shelf-toggle-vol]").forEach((b) => b.addEventListener("click", () => {
      const [id, v] = (b.dataset.shelfToggleVol || "").split("||");
      const it = (appState.physicalShelf || {})[id];
      if (it) toggleShelfVolume(it, Number(v));
    }));
    stage.querySelectorAll("[data-shelf-grow]").forEach((b) => b.addEventListener("click", () => {
      const it = (appState.physicalShelf || {})[b.dataset.shelfGrow];
      if (it) {
        const norm = normalizeShelfItem(it);
        setShelfTotalVols(it, Math.min(150, norm.totalVols + 5));
      }
    }));
    stage.querySelectorAll("[data-shelf-buy-vol]").forEach((b) => b.addEventListener("click", () => {
      const [title, v] = (b.dataset.shelfBuyVol || "").split("||");
      if (title) openCollectorForVolume(title, "single", Number(v) || 1);
    }));
    stage.querySelectorAll("[data-shelf-ed]").forEach((sel) => sel.addEventListener("change", () => {
      const it = (appState.physicalShelf || {})[sel.dataset.shelfEd];
      if (it) updateShelfItem(it, 0, sel.value);
    }));
    stage.querySelectorAll("[data-shelf-shop]").forEach((b) => b.addEventListener("click", () => {
      openCollectorForTitle(b.dataset.shelfShop, "single");
    }));

    // Upcoming & Print Pre-Orders Tab events
    stage.querySelectorAll("[data-up-kind]").forEach((b) => b.addEventListener("click", () => {
      upKind = b.dataset.upKind;
      loadUpcomingFeed(true);
    }));
    stage.querySelectorAll("[data-pre-filter]").forEach((b) => b.addEventListener("click", () => {
      preorderFilter = b.dataset.preFilter;
      loadPrintPreorders();
    }));
    stage.querySelectorAll("[data-pre-buy-idx]").forEach((b) => b.addEventListener("click", () => {
      const it = (preorderData.items || [])[Number(b.dataset.preBuyIdx)];
      if (!it) return;
      openCollectorForVolume(it.title, it.edition || "single", 1, {
        title: it.title,
        author: it.author || "",
        isbn13: it.isbn13 || "",
        publisher: it.publisher || "",
        coverUrl: it.cover || "",
        editionTag: it.edition || "single",
        volume: 1,
      });
    }));
    stage.querySelectorAll("[data-up-origin]").forEach((b) => b.addEventListener("click", () => {
      upOrigin = b.dataset.upOrigin;
      loadUpcomingFeed(true);
    }));
    document.getElementById("sel-up-sort")?.addEventListener("change", (e) => {
      upSort = e.target.value;
      loadUpcomingFeed(true);
    });
    document.getElementById("btn-up-retry")?.addEventListener("click", () => loadUpcomingFeed(false));
    document.getElementById("btn-up-prev")?.addEventListener("click", () => {
      if (upPage > 1) { upPage--; loadUpcomingFeed(false); document.getElementById("home")?.scrollTo({ top: 0, behavior: "smooth" }); }
    });
    document.getElementById("btn-up-next")?.addEventListener("click", () => {
      upPage++; loadUpcomingFeed(false); document.getElementById("home")?.scrollTo({ top: 0, behavior: "smooth" });
    });
    stage.querySelectorAll("[data-up-watch]").forEach((b) => b.addEventListener("click", (e) => {
      e.stopPropagation();
      const id = b.dataset.upWatch;
      const item = (upData.items || []).find((x) => x.id === id)
        || (preorderData.items || []).find((x) => x.id === id)
        || (appState.upcomingWatchlist || {})[id];
      if (item) toggleUpcomingWatch(item);
    }));
    stage.querySelectorAll("[data-up-read]").forEach((b) => b.addEventListener("click", () => {
      openManga = null;
      activeTab = "browse";
      filters.query = b.dataset.upRead;
      updateNavActive();
      pushNav();
      loadCatalog(true);
    }));
    stage.querySelectorAll("[data-up-buy]").forEach((b) => b.addEventListener("click", () => {
      openCollectorForTitle(b.dataset.upBuy, "single");
    }));
  }

  /* ==================== CTRL+K LIVE SPOTLIGHT & PHONE SYNC MODAL ==================== */
  function closeModal() {
    cmdkOpen = false;
    const root = document.getElementById("modal-root");
    if (root) { root.classList.add("hidden"); root.innerHTML = ""; }
  }

  function openCmdkModal() {
    cmdkOpen = true;
    cmdkIdx = 0;
    cmdkResults = (catalogData.items || []).slice(0, 10);
    const root = document.getElementById("modal-root");
    if (!root) return;
    root.classList.remove("hidden");
    root.innerHTML = `
      <div class="modal-card" role="dialog" aria-label="Quick Search Manga">
        <div class="cmdk-head">
          <span style="color:var(--red);font-weight:800;">●</span>
          <input id="cmdk-inp" type="text" placeholder="Search 60,000+ manga &amp; manhwa live (e.g. Berserk, Vagabond, Solo Leveling)..." autocomplete="off" spellcheck="false" />
          <button class="search-clear" id="cmdk-close" type="button">ESC</button>
        </div>
        <div class="cmdk-results" id="cmdk-list"></div>
        <div class="cmdk-foot">
          <span>↑↓ Navigate</span>
          <span>Enter Open Manga</span>
          <span>Live MangaDex Search</span>
        </div>
      </div>
    `;
    renderCmdkList();
    const inp = document.getElementById("cmdk-inp");
    document.getElementById("cmdk-close")?.addEventListener("click", closeModal);
    inp?.focus();
    inp?.addEventListener("input", () => {
      const q = inp.value.trim();
      clearTimeout(cmdkTimer);
      if (!q) {
        cmdkResults = (catalogData.items || []).slice(0, 10);
        cmdkIdx = 0;
        renderCmdkList();
        return;
      }
      cmdkTimer = setTimeout(async () => {
        try {
          const res = await apiSearchManga({ query: q, limit: 12, offset: 0, sort: "popular" });
          if (res && res.ok) {
            cmdkResults = res.items || [];
            cmdkIdx = 0;
            renderCmdkList();
          }
        } catch (_) {}
      }, 240);
    });
    inp?.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown") { e.preventDefault(); cmdkIdx = Math.min(Math.max(0, cmdkResults.length - 1), cmdkIdx + 1); renderCmdkList(); }
      else if (e.key === "ArrowUp") { e.preventDefault(); cmdkIdx = Math.max(0, cmdkIdx - 1); renderCmdkList(); }
      else if (e.key === "Enter" && cmdkResults[cmdkIdx]) { e.preventDefault(); const pick = cmdkResults[cmdkIdx]; closeModal(); openMangaDetail(pick); }
      else if (e.key === "Escape") { e.preventDefault(); closeModal(); }
    });
  }

  function renderCmdkList() {
    const list = document.getElementById("cmdk-list");
    if (!list) return;
    if (!cmdkResults.length) {
      list.innerHTML = `<div class="empty-state" style="padding:24px;">No manga found. Try another title.</div>`;
      return;
    }
    list.innerHTML = cmdkResults.map((m, idx) => `
      <button class="cmdk-row ${idx === cmdkIdx ? "active" : ""}" data-cmdk-pick="${idx}" type="button">
        <img class="cmdk-thumb" src="${esc(proxiedImg(m.coverThumb || m.coverLarge))}" alt="" onerror="this.style.display='none';" />
        <div style="display:flex;flex-direction:column;gap:2px;min-width:0;flex:1;">
          <strong style="font-size:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(m.title)}</strong>
          <small style="font-size:12px;color:var(--muted);">${esc(m.type || "Manga")}${m.year ? ` · ${m.year}` : ""}${m.follows ? ` · ${formatFollows(m.follows)}` : ""}</small>
        </div>
      </button>
    `).join("");
    list.querySelectorAll("[data-cmdk-pick]").forEach((b) => b.addEventListener("click", () => {
      const pick = cmdkResults[Number(b.dataset.cmdkPick)];
      closeModal();
      if (pick) openMangaDetail(pick);
    }));
  }

  function normalizeReaderTheme(raw) {
    if (raw === "oled") return "oled";
    if (raw === "paper" || raw === "warm") return "paper";
    return "ink";
  }

  async function exportLibraryBackup() {
    const today = new Date().toISOString().slice(0, 10);
    const filename = `koma-backup-${today}.json`;
    const payload = {
      app: "koma",
      version: 1,
      exportedAt: new Date().toISOString(),
      state: appState,
    };
    if (invoke) {
      try {
        const res = await invoke("export_backup", { payload, filename });
        if (res && res.ok) {
          const savedName = res.filename || filename;
          showToast(`Backup saved to Downloads/${savedName}`);
          const note = document.getElementById("backup-status-note");
          if (note) note.textContent = `Saved to Downloads/${savedName}`;
          return;
        }
      } catch (e) {
        showToast("Backup export failed: " + String(e));
        return;
      }
    }
    try {
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      showToast(`Downloaded ${filename}`);
    } catch (e) {
      showToast("Backup download failed: " + String(e));
    }
  }

  function importLibraryBackupText(rawText) {
    let parsed;
    try {
      parsed = JSON.parse(rawText);
    } catch (_) {
      showToast("Invalid JSON file.");
      return;
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      showToast("Backup file format not recognized.");
      return;
    }
    const candidate = (parsed.state && typeof parsed.state === "object" && !Array.isArray(parsed.state))
      ? parsed.state
      : parsed;

    const knownKeys = ["saved", "history", "readChapters", "physicalShelf", "upcomingWatchlist"];
    const hasAnyKnown = knownKeys.some((k) => Object.prototype.hasOwnProperty.call(candidate, k));
    if (!hasAnyKnown) {
      showToast("File does not contain a Koma library backup.");
      return;
    }

    const next = JSON.parse(JSON.stringify(DEFAULT_STATE));
    if (candidate.saved && typeof candidate.saved === "object" && !Array.isArray(candidate.saved)) {
      next.saved = candidate.saved;
    }
    if (Array.isArray(candidate.history)) {
      next.history = candidate.history.slice(0, 120);
    }
    if (candidate.readChapters && typeof candidate.readChapters === "object" && !Array.isArray(candidate.readChapters)) {
      next.readChapters = candidate.readChapters;
    }
    if (candidate.physicalShelf && typeof candidate.physicalShelf === "object" && !Array.isArray(candidate.physicalShelf)) {
      next.physicalShelf = candidate.physicalShelf;
    }
    if (candidate.upcomingWatchlist && typeof candidate.upcomingWatchlist === "object" && !Array.isArray(candidate.upcomingWatchlist)) {
      next.upcomingWatchlist = candidate.upcomingWatchlist;
    }
    if (typeof candidate.nearbyCity === "string" && candidate.nearbyCity.trim()) {
      next.nearbyCity = candidate.nearbyCity.trim();
    }
    if (Number.isFinite(Number(candidate.nearbyRadiusKm))) {
      next.nearbyRadiusKm = Math.max(2, Math.min(100, Number(candidate.nearbyRadiusKm)));
    }
    if (["strip", "single", "double"].includes(candidate.readerMode)) {
      next.readerMode = candidate.readerMode;
    }
    if (["auto", "rtl", "ltr"].includes(candidate.readerDirection)) {
      next.readerDirection = candidate.readerDirection;
    }
    if (["dark", "oled", "paper"].includes(candidate.uiTheme)) {
      next.uiTheme = candidate.uiTheme;
    }
    if (typeof candidate.readerTheme === "string") {
      next.readerTheme = normalizeReaderTheme(candidate.readerTheme);
    }
    if (Number.isFinite(Number(candidate.readerBrightness))) {
      next.readerBrightness = Math.max(55, Math.min(100, Number(candidate.readerBrightness)));
    }
    if (Number.isFinite(Number(candidate.readerZoom))) {
      next.readerZoom = Math.max(60, Math.min(220, Number(candidate.readerZoom)));
    }
    if (Number.isFinite(Number(candidate.pageZoom))) {
      next.pageZoom = Math.max(100, Math.min(320, Number(candidate.pageZoom)));
    }
    if (typeof candidate.dataSaver === "boolean") {
      next.dataSaver = candidate.dataSaver;
    }
    if (typeof candidate.preferredLang === "string" && candidate.preferredLang.trim()) {
      next.preferredLang = candidate.preferredLang.trim();
    }

    appState = next;
    applyUiTheme();
    persistState();
    updateNavCounts();
    renderMain();
    openSyncModal();

    const savedCnt = Object.keys(appState.saved || {}).length;
    const histCnt = (appState.history || []).length;
    const shelfCnt = Object.keys(appState.physicalShelf || {}).length;
    showToast(`Restored ${savedCnt} saved, ${histCnt} history, ${shelfCnt} shelf items.`);
  }

  function openSyncModal() {
    const root = document.getElementById("modal-root");
    if (!root) return;
    const lanUrl = serverInfo?.lanUrl || location.origin;
    const uiTheme = appState.uiTheme || "dark";
    const rMode = appState.readerMode || "strip";
    const rTheme = normalizeReaderTheme(appState.readerTheme);
    const rDir = appState.readerDirection || "auto";
    const savedCount = Object.keys(appState.saved || {}).length;
    const historyCount = (appState.history || []).length;
    const shelfCount = Object.keys(appState.physicalShelf || {}).length;
    root.classList.remove("hidden");
    root.innerHTML = `
      <div class="modal-card" style="padding:26px;max-height:84vh;overflow-y:auto;" role="dialog" aria-label="Settings">
        <div class="col-bar" style="margin-bottom:14px;">
          <span class="eyebrow-tag">Settings</span>
          <button class="search-clear" id="sync-close" type="button">&times;</button>
        </div>

        <div style="display:flex;flex-direction:column;gap:18px;">
          <div>
            <div style="font:700 13px/1.2 var(--font-body);margin-bottom:8px;">App Theme</div>
            <div class="chip-group">
              ${[["dark", "Ink Dark"], ["oled", "OLED Black"], ["paper", "Warm Paper"]].map(([v, lbl]) => `
                <button class="chip ${uiTheme === v ? "on" : ""}" data-set-uitheme="${v}" type="button">${lbl}</button>
              `).join("")}
            </div>
          </div>

          <div>
            <div style="font:700 13px/1.2 var(--font-body);margin-bottom:8px;">Default Reading Mode</div>
            <div class="chip-group">
              ${[["strip", "Vertical Strip"], ["single", "Single Page"], ["double", "Double Spread"]].map(([v, lbl]) => `
                <button class="chip ${rMode === v ? "on" : ""}" data-set-rmode="${v}" type="button">${lbl}</button>
              `).join("")}
            </div>
          </div>

          <div>
            <div style="font:700 13px/1.2 var(--font-body);margin-bottom:8px;">Reader Theme</div>
            <div class="chip-group">
              ${[["ink", "Dark Ink"], ["oled", "OLED Black"], ["paper", "Warm Paper"]].map(([v, lbl]) => `
                <button class="chip ${rTheme === v ? "on" : ""}" data-set-rtheme="${v}" type="button">${lbl}</button>
              `).join("")}
            </div>
          </div>

          <div>
            <div style="font:700 13px/1.2 var(--font-body);margin-bottom:8px;">Reading Direction &amp; Quality</div>
            <div class="chip-group">
              <button class="chip ${rDir === "auto" ? "on" : ""}" data-set-rdir="auto" type="button">Auto</button>
              <button class="chip ${rDir === "rtl" ? "on" : ""}" data-set-rdir="rtl" type="button">RTL (Manga)</button>
              <button class="chip ${rDir === "ltr" ? "on" : ""}" data-set-rdir="ltr" type="button">LTR (Manhwa)</button>
              <button class="chip ${appState.dataSaver ? "on" : ""}" id="btn-set-saver" type="button">Data Saver: ${appState.dataSaver ? "ON" : "OFF"}</button>
            </div>
          </div>

          <div style="border-top:1px solid var(--border);padding-top:16px;">
            <div style="font:700 14px/1.2 var(--font-display);margin-bottom:4px;">Library Backup</div>
            <p style="font-size:12.5px;color:var(--muted-2);margin-bottom:10px;">${savedCount} saved · ${historyCount} history · ${shelfCount} print shelf items. Export or restore as JSON.</p>
            <div class="chip-group" style="gap:8px;">
              <button class="chip" id="btn-backup-export" type="button" style="display:inline-flex;align-items:center;gap:6px;">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
                <span>Export JSON</span>
              </button>
              <button class="chip" id="btn-backup-import" type="button" style="display:inline-flex;align-items:center;gap:6px;">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
                <span>Import JSON</span>
              </button>
              <input id="inp-backup-file" type="file" accept=".json,application/json" style="display:none;" />
            </div>
            <div id="backup-status-note" style="font-size:11.5px;color:var(--muted);margin-top:6px;"></div>
          </div>

          <div style="border-top:1px solid var(--border);padding-top:16px;">
            <div style="font:700 15px/1.2 var(--font-display);margin-bottom:4px;">Phone Sync over Wi-Fi</div>
            <p style="font-size:13px;color:var(--muted-2);margin-bottom:14px;">Scan on your phone (same Wi-Fi) to read with your synced library and history.</p>
            <div style="display:flex;flex-direction:column;align-items:center;gap:10px;">
              <div id="sync-qr-box" style="padding:12px;background:#ffffff;border:1px solid var(--border);border-radius:14px;"></div>
              <code style="font:600 12.5px/1 var(--font-mono);padding:7px 13px;border-radius:999px;background:var(--pill-bg);">${esc(lanUrl)}</code>
            </div>
          </div>

          <div style="border-top:1px solid var(--border);padding-top:12px;font-size:12px;color:var(--muted);display:flex;flex-wrap:wrap;gap:12px;">
            <span><strong>Ctrl+K</strong> Quick Search</span>
            <span><strong>Arrows</strong> Turn Pages</span>
            <span><strong>M</strong> Reader Mode</span>
            <span><strong>+ / - / 0</strong> Zoom</span>
            <span><strong>Ctrl + Scroll</strong> Zoom at cursor</span>
            <span><strong>F</strong> Fullscreen</span>
          </div>
        </div>
      </div>
    `;
    document.getElementById("sync-close")?.addEventListener("click", closeModal);
    document.getElementById("btn-backup-export")?.addEventListener("click", exportLibraryBackup);
    const fileInp = document.getElementById("inp-backup-file");
    document.getElementById("btn-backup-import")?.addEventListener("click", () => fileInp?.click());
    fileInp?.addEventListener("change", (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const fr = new FileReader();
      fr.onload = () => importLibraryBackupText(String(fr.result || ""));
      fr.onerror = () => showToast("Could not read selected file.");
      fr.readAsText(file);
      e.target.value = "";
    });
    root.querySelectorAll("[data-set-uitheme]").forEach((b) => b.addEventListener("click", () => {
      appState.uiTheme = b.dataset.setUitheme;
      applyUiTheme();
      persistState();
      openSyncModal();
    }));
    root.querySelectorAll("[data-set-rmode]").forEach((b) => b.addEventListener("click", () => {
      appState.readerMode = b.dataset.setRmode;
      persistState();
      openSyncModal();
    }));
    root.querySelectorAll("[data-set-rtheme]").forEach((b) => b.addEventListener("click", () => {
      appState.readerTheme = b.dataset.setRtheme;
      persistState();
      openSyncModal();
    }));
    root.querySelectorAll("[data-set-rdir]").forEach((b) => b.addEventListener("click", () => {
      appState.readerDirection = b.dataset.setRdir;
      persistState();
      openSyncModal();
    }));
    document.getElementById("btn-set-saver")?.addEventListener("click", () => {
      appState.dataSaver = !appState.dataSaver;
      persistState();
      openSyncModal();
    });
    const qrBox = document.getElementById("sync-qr-box");
    if (qrBox && window.KomaQR && window.KomaQR.renderSvg) {
      qrBox.innerHTML = window.KomaQR.renderSvg(lanUrl, 180);
    } else if (qrBox && window.VektorQR && window.VektorQR.renderSvg) {
      qrBox.innerHTML = window.VektorQR.renderSvg(lanUrl, 180);
    } else if (qrBox) {
      qrBox.innerHTML = `<div style="padding:18px;font-size:13px;">Open <strong>${esc(lanUrl)}</strong> in your phone browser</div>`;
    }
  }

  /* ==================== GLOBAL CHROME, MOUSE HISTORY & KEYBOARD SHORTCUTS ==================== */
  function initChrome() {
    if (!isTauri) {
      const wc = document.getElementById("win-controls");
      if (wc) wc.classList.add("hidden");
    } else {
      document.documentElement.classList.add("is-tauri");
      const maxBtn = document.getElementById("btn-max");
      const updateMaxIcon = (res) => {
        if (!maxBtn || !res) return;
        const isMax = Boolean(res.maximized || res.fullscreen);
        const svg = maxBtn.querySelector("svg");
        if (svg) {
          svg.innerHTML = isMax
            ? '<path d="M3.5 1.5h7v7M1.5 3.5h7v7h-7z" fill="none" stroke="currentColor" stroke-width="1.3"/>'
            : '<rect x="2.2" y="2.2" width="7.6" height="7.6" fill="none" stroke="currentColor" stroke-width="1.3" rx="1"/>';
        }
      };
      document.getElementById("btn-min")?.addEventListener("click", () => invoke("window_minimize"));
      maxBtn?.addEventListener("click", async () => updateMaxIcon(await invoke("window_toggle_maximize")));
      document.getElementById("btn-close")?.addEventListener("click", () => invoke("window_close"));

      const tb = document.getElementById("titlebar");
      if (tb) {
        tb.addEventListener("mousedown", (e) => {
          if (e.button !== 0 || e.target.closest("button, input, select, a")) return;
          if (e.detail >= 2) {
            e.preventDefault();
            invoke("window_toggle_maximize").then(updateMaxIcon);
            return;
          }
          const sx = e.screenX, sy = e.screenY;
          const onMove = (me) => {
            if (Math.abs(me.screenX - sx) >= 4 || Math.abs(me.screenY - sy) >= 4) {
              cleanup();
              invoke("window_start_drag");
            }
          };
          const cleanup = () => {
            window.removeEventListener("mousemove", onMove);
            window.removeEventListener("mouseup", cleanup);
          };
          window.addEventListener("mousemove", onMove);
          window.addEventListener("mouseup", cleanup);
        });
      }
    }

    document.getElementById("btn-logo-home")?.addEventListener("click", () => {
      openManga = null;
      activeTab = "browse";
      updateNavActive();
      pushNav();
      renderMain();
    });
    document.querySelectorAll(".nav-link[data-tab]").forEach((b) => b.addEventListener("click", () => {
      openManga = null;
      activeTab = b.dataset.tab;
      updateNavActive();
      pushNav();
      if (activeTab === "upcoming" && !(upData.items || []).length && upKind !== "watchlist") {
        loadUpcomingFeed(true);
      } else if (activeTab === "collect" && !collectOffersData) {
        loadCollectorOffersForStandalone();
      } else {
        renderMain();
      }
    }));
    document.getElementById("btn-nav-back")?.addEventListener("click", () => navGo(-1));
    document.getElementById("btn-nav-fwd")?.addEventListener("click", () => navGo(1));
    document.getElementById("btn-open-cmdk")?.addEventListener("click", openCmdkModal);
    document.getElementById("btn-open-sync")?.addEventListener("click", openSyncModal);
    document.getElementById("modal-root")?.addEventListener("mousedown", (e) => {
      if (e.target.id === "modal-root") closeModal();
    });

    // Close genre popover on outside click
    document.addEventListener("click", (e) => {
      if (genrePopoverOpen && !e.target.closest(".genre-wrap")) {
        genrePopoverOpen = false;
        renderMain();
      }
    });

    // Mouse Back / Forward side buttons (capture phase + BrowserBack/Forward keys)
    let lastMouseNavAt = 0;
    const triggerMouseNav = (delta) => {
      const now = Date.now();
      if (now - lastMouseNavAt < 110) return;
      lastMouseNavAt = now;
      navGo(delta);
    };
    window.addEventListener("mousedown", (e) => {
      if (e.button === 3 || e.button === 4) { e.preventDefault(); e.stopPropagation(); }
    }, { capture: true });
    window.addEventListener("auxclick", (e) => {
      if (e.button === 3 || e.button === 4) { e.preventDefault(); e.stopPropagation(); }
    }, { capture: true });
    window.addEventListener("mouseup", (e) => {
      if (e.button === 3) { e.preventDefault(); e.stopPropagation(); triggerMouseNav(-1); }
      else if (e.button === 4) { e.preventDefault(); e.stopPropagation(); triggerMouseNav(1); }
    }, { capture: true });

    window.addEventListener("keydown", (e) => {
      if (e.key === "BrowserBack") { e.preventDefault(); triggerMouseNav(-1); return; }
      if (e.key === "BrowserForward") { e.preventDefault(); triggerMouseNav(1); return; }
      if (e.key === "F11" && isTauri) {
        e.preventDefault();
        invoke("window_toggle_fullscreen");
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (cmdkOpen) closeModal();
        else openCmdkModal();
        return;
      }
      if (e.altKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
        e.preventDefault();
        navGo(e.key === "ArrowLeft" ? -1 : 1);
        return;
      }
      if (e.key === "Escape") {
        if (!document.getElementById("modal-root")?.classList.contains("hidden")) { closeModal(); return; }
        if (reader.open) { closeReader(); return; }
        if (openManga) { openManga = null; updateNavActive(); pushNav(); renderMain(); return; }
      }

      if (reader.open && (e.ctrlKey || e.metaKey) && ["=", "+", "-", "_", "0"].includes(e.key)) {
        e.preventDefault();
        if (e.key === "0") resetReaderZoom();
        else stepReaderZoom(e.key === "-" || e.key === "_" ? -1 : 1);
        return;
      }

      if (document.activeElement && ["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement.tagName)) return;

      if (reader.open) {
        const mode = appState.readerMode || "strip";
        const vp = document.getElementById("reader-viewport");
        if (e.key === "+" || e.key === "=") { e.preventDefault(); stepReaderZoom(1); return; }
        if (e.key === "-" || e.key === "_") { e.preventDefault(); stepReaderZoom(-1); return; }
        if (e.key === "0") { e.preventDefault(); resetReaderZoom(); return; }
        if (e.shiftKey && e.key === "ArrowRight") { e.preventDefault(); readerGoChapter(1); return; }
        if (e.shiftKey && e.key === "ArrowLeft") { e.preventDefault(); readerGoChapter(-1); return; }
        if (e.key === "ArrowDown" || e.key === "PageDown" || e.key === " ") {
          e.preventDefault();
          if (mode === "strip") vp?.scrollBy({ top: window.innerHeight * 0.72, behavior: "smooth" });
          else readerTurnPage(1);
        } else if (e.key === "ArrowUp" || e.key === "PageUp") {
          e.preventDefault();
          if (mode === "strip") vp?.scrollBy({ top: -(window.innerHeight * 0.72), behavior: "smooth" });
          else readerTurnPage(-1);
        } else if (e.key === "ArrowRight" || e.key.toLowerCase() === "d") {
          e.preventDefault();
          if (mode === "strip") readerGoChapter(1);
          else readerTurnPage(isReaderRtl() ? -1 : 1);
        } else if (e.key === "ArrowLeft" || e.key.toLowerCase() === "a") {
          e.preventDefault();
          if (mode === "strip") readerGoChapter(-1);
          else readerTurnPage(isReaderRtl() ? 1 : -1);
        } else if (e.key.toLowerCase() === "j" || e.key.toLowerCase() === "s") {
          e.preventDefault();
          if (mode === "strip") vp?.scrollBy({ top: 340, behavior: "smooth" });
          else readerTurnPage(1);
        } else if (e.key.toLowerCase() === "k" || e.key.toLowerCase() === "w") {
          e.preventDefault();
          if (mode === "strip") vp?.scrollBy({ top: -340, behavior: "smooth" });
          else readerTurnPage(-1);
        } else if (e.key.toLowerCase() === "m") {
          e.preventDefault();
          const modes = ["strip", "single", "double"];
          appState.readerMode = modes[(modes.indexOf(mode) + 1) % modes.length];
          persistState();
          renderReader();
          showToast(`Reader mode: ${appState.readerMode}`);
        } else if (e.key.toLowerCase() === "f" && isTauri) {
          e.preventDefault();
          invoke("window_toggle_fullscreen");
        }
      }
    });

    if (!isTauri && "serviceWorker" in navigator) {
      navigator.serviceWorker.register("./sw.js").catch(() => {});
    }
  }

  document.addEventListener("DOMContentLoaded", async () => {
    const scrubInputs = (root) => {
      (root || document).querySelectorAll("input, textarea").forEach((el) => {
        if (["checkbox", "radio", "file", "range", "button", "submit"].includes(el.type)) return;
        el.setAttribute("autocomplete", "chrome-off");
        el.setAttribute("autocorrect", "off");
        el.setAttribute("autocapitalize", "off");
        el.setAttribute("spellcheck", "false");
        el.setAttribute("aria-autocomplete", "none");
        el.setAttribute("data-form-type", "other");
        el.removeAttribute("name");
        el.removeAttribute("list");
      });
      (root || document).querySelectorAll("form").forEach((f) => f.setAttribute("autocomplete", "off"));
    };
    scrubInputs(document);
    const scrubTarget = (e) => {
      if (e.target && (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA")) scrubInputs(e.target.parentElement || document);
    };
    document.addEventListener("mousedown", scrubTarget, { capture: true });
    document.addEventListener("focusin", scrubTarget, { capture: true });
    applyUiTheme();
    initChrome();
    await hydrateState();
    pushNav();
    await loadCatalog(true);
  });
})();
