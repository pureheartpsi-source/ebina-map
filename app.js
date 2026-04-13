const state = {
  query: "",
  ticketType: "all",
  category: "all",
  area: "all",
  sortBy: "area",
  selectedId: null,
};

const ticketClassMap = {
  both: "map-pin--both",
  common: "map-pin--common",
  local: "map-pin--local",
  other: "map-pin--other",
};

const data = window.EBINA_STORE_DATA;

if (!data) {
  throw new Error("店舗データが読み込めませんでした。先に data/stores.js を生成してください。");
}

const totalStoresValue = document.querySelector("#totalStoresValue");
const geocodedStoresValue = document.querySelector("#geocodedStoresValue");
const generatedAtValue = document.querySelector("#generatedAtValue");
const resultsSummary = document.querySelector("#resultsSummary");
const resultsNote = document.querySelector("#resultsNote");
const resultsList = document.querySelector("#resultsList");
const detailCard = document.querySelector("#detailCard");
const searchInput = document.querySelector("#searchInput");
const categorySelect = document.querySelector("#categorySelect");
const areaSelect = document.querySelector("#areaSelect");
const sortSelect = document.querySelector("#sortSelect");
const ticketTypeChips = document.querySelector("#ticketTypeChips");
const resetButton = document.querySelector("#resetButton");
const fitButton = document.querySelector("#fitButton");
const showMapButton = document.querySelector("#showMapButton");
const showListButton = document.querySelector("#showListButton");
const toggleFiltersButton = document.querySelector("#toggleFiltersButton");
const mobileScrim = document.querySelector("#mobileScrim");

const markersById = new Map();
const storesById = new Map(data.stores.map((store) => [store.id, store]));

const map = L.map("map", {
  preferCanvas: true,
  zoomControl: true,
});

L.tileLayer("https://cyberjapandata.gsi.go.jp/xyz/pale/{z}/{x}/{y}.png", {
  attribution:
    '<a href="https://maps.gsi.go.jp/development/ichiran.html" target="_blank" rel="noreferrer">地理院タイル</a>',
  maxZoom: 18,
}).addTo(map);

const markerLayer = L.layerGroup().addTo(map);

function isMobileViewport() {
  return window.matchMedia("(max-width: 980px)").matches;
}

function updateMobileButtons() {
  if (!showMapButton || !showListButton) {
    return;
  }

  const isMap = document.body.classList.contains("mobile-view-map");
  showMapButton.classList.toggle("is-active", isMap);
  showListButton.classList.toggle("is-active", !isMap);
  showMapButton.setAttribute("aria-pressed", String(isMap));
  showListButton.setAttribute("aria-pressed", String(!isMap));
  toggleFiltersButton.setAttribute(
    "aria-pressed",
    String(document.body.classList.contains("filters-open")),
  );
}

function syncMapSizeLater() {
  window.setTimeout(() => {
    map.invalidateSize();
  }, 220);
}

function setMobileView(view) {
  if (!isMobileViewport()) {
    document.body.classList.remove("mobile-view-map", "mobile-view-list");
    updateMobileButtons();
    syncMapSizeLater();
    return;
  }

  document.body.classList.toggle("mobile-view-map", view === "map");
  document.body.classList.toggle("mobile-view-list", view === "list");
  updateMobileButtons();
  syncMapSizeLater();
}

function setFiltersOpen(isOpen) {
  document.body.classList.toggle("filters-open", isOpen && isMobileViewport());
  updateMobileButtons();
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function formatGeneratedAt(value) {
  if (!value) {
    return "不明";
  }

  const date = new Date(value);
  return new Intl.DateTimeFormat("ja-JP", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

function populateSelect(select, values, allLabel) {
  select.options[0].textContent = allLabel;

  values.forEach((value) => {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = value;
    select.append(option);
  });
}

function buildTicketTypeChips() {
  const fragment = document.createDocumentFragment();
  const values = ["all", ...data.meta.filters.ticketTypes];

  values.forEach((value) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "chip-button";
    button.dataset.ticketType = value;
    button.textContent = value === "all" ? "すべて" : value;
    button.setAttribute("aria-pressed", value === "all" ? "true" : "false");
    if (value === "all") {
      button.classList.add("is-active");
    }
    fragment.append(button);
  });

  ticketTypeChips.append(fragment);
}

function storeMatches(store) {
  const query = state.query.trim().toLowerCase();

  if (state.ticketType !== "all" && store.ticketType !== state.ticketType) {
    return false;
  }

  if (state.category !== "all" && store.category !== state.category) {
    return false;
  }

  if (state.area !== "all" && store.area !== state.area) {
    return false;
  }

  if (!query) {
    return true;
  }

  const haystack = [
    store.name,
    store.area,
    store.category,
    store.ticketType,
    store.address,
    store.building,
    store.phone,
  ]
    .join(" ")
    .toLowerCase();

  return haystack.includes(query);
}

function sortStores(stores) {
  const collator = new Intl.Collator("ja");

  return [...stores].sort((left, right) => {
    if (state.sortBy === "name") {
      return collator.compare(left.name, right.name);
    }

    if (state.sortBy === "category") {
      return (
        collator.compare(left.category, right.category) ||
        collator.compare(left.name, right.name)
      );
    }

    return (
      collator.compare(left.area, right.area) ||
      collator.compare(left.name, right.name)
    );
  });
}

function getFilteredStores() {
  return sortStores(data.stores.filter(storeMatches));
}

function popupHtml(store) {
  return `
    <article class="popup-card">
      <h3>${escapeHtml(store.name)}</h3>
      <p>${escapeHtml(store.ticketType || "券種不明")} / ${escapeHtml(store.category || "業種不明")}</p>
      <p>${escapeHtml(store.address || "住所不明")}</p>
      ${store.phone ? `<p>電話: ${escapeHtml(store.phone)}</p>` : ""}
    </article>
  `;
}

function createMarker(store) {
  const marker = L.marker([store.location.lat, store.location.lng], {
    icon: L.divIcon({
      className: "map-pin-anchor",
      html: `<span class="map-pin ${ticketClassMap[store.ticketKey] || "map-pin--other"}"></span>`,
      iconSize: [22, 22],
      iconAnchor: [11, 22],
      popupAnchor: [0, -22],
    }),
    title: store.name,
  });

  marker.bindPopup(popupHtml(store), { autoPanPadding: [24, 24] });
  marker.on("click", () => selectStore(store.id, { openPopup: true }));
  markersById.set(store.id, marker);
  return marker;
}

function ensureMarkers() {
  data.stores
    .filter((store) => store.location.lat != null && store.location.lng != null)
    .forEach((store) => {
      if (!markersById.has(store.id)) {
        createMarker(store);
      }
    });
}

function setMarkerSelected(storeId) {
  markersById.forEach((marker, id) => {
    const pin = marker.getElement()?.querySelector(".map-pin");
    if (!pin) {
      return;
    }

    pin.classList.toggle("is-selected", id === storeId);
  });
}

function renderDetail(store) {
  if (!store) {
    detailCard.innerHTML = `
      <p class="detail-card__placeholder">
        一覧または地図のピンを選ぶと店舗詳細をここに表示します。
      </p>
    `;
    return;
  }

  detailCard.innerHTML = `
    <div class="detail-card__headline">
      <div>
        <p class="panel__eyebrow">Selected Store</p>
        <h3>${escapeHtml(store.name)}</h3>
      </div>
      <span class="badge badge--ticket">${escapeHtml(store.ticketType || "券種不明")}</span>
    </div>
    <div class="detail-grid">
      <div class="detail-item">
        <strong>地域</strong>
        <span>${escapeHtml(store.area || "未設定")}</span>
      </div>
      <div class="detail-item">
        <strong>業種</strong>
        <span>${escapeHtml(store.category || "未設定")}</span>
      </div>
      <div class="detail-item">
        <strong>住所</strong>
        <span>${escapeHtml(store.address || "未設定")}</span>
      </div>
      <div class="detail-item">
        <strong>建物名</strong>
        <span>${escapeHtml(store.building || "なし")}</span>
      </div>
      <div class="detail-item">
        <strong>電話番号</strong>
        <span>${escapeHtml(store.phone || "未設定")}</span>
      </div>
      <div class="detail-item">
        <strong>地図座標</strong>
        <span>${
          store.location.lat != null
            ? `${store.location.lat.toFixed(6)}, ${store.location.lng.toFixed(6)}`
            : "未取得"
        }</span>
      </div>
    </div>
  `;
}

function renderResults(stores) {
  resultsList.innerHTML = "";

  if (!stores.length) {
    const item = document.createElement("li");
    item.className = "empty-state";
    item.textContent = "条件に合う店舗が見つかりませんでした。条件を少し広げてみてください。";
    resultsList.append(item);
    return;
  }

  const fragment = document.createDocumentFragment();

  stores.forEach((store) => {
    const item = document.createElement("li");
    item.className = `result-card${state.selectedId === store.id ? " is-active" : ""}`;
    item.tabIndex = 0;
    item.setAttribute("role", "button");
    item.setAttribute("aria-label", `${store.name} を選択`);
    item.innerHTML = `
      <div class="result-card__meta">
        ${store.area ? `<span class="badge badge--area">${escapeHtml(store.area)}</span>` : ""}
        ${
          store.ticketType
            ? `<span class="badge badge--ticket">${escapeHtml(store.ticketType)}</span>`
            : ""
        }
        ${store.category ? `<span class="badge badge--category">${escapeHtml(store.category)}</span>` : ""}
      </div>
      <h3 class="result-card__name">${escapeHtml(store.name)}</h3>
      <p class="result-card__address">${escapeHtml(store.address || "住所未設定")}</p>
      <p class="result-card__footer">${
        store.location.lat != null ? "地図表示あり" : "地図座標未取得"
      }${store.phone ? ` / ${escapeHtml(store.phone)}` : ""}</p>
    `;

    const onSelect = () =>
      selectStore(store.id, {
        openPopup: true,
        panToMarker: true,
        switchToMapOnMobile: true,
      });
    item.addEventListener("click", onSelect);
    item.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        onSelect();
      }
    });
    fragment.append(item);
  });

  resultsList.append(fragment);
}

function renderMarkers(stores) {
  markerLayer.clearLayers();

  const visibleStores = stores.filter(
    (store) => store.location.lat != null && store.location.lng != null,
  );

  visibleStores.forEach((store) => {
    const marker = markersById.get(store.id);
    if (marker) {
      markerLayer.addLayer(marker);
    }
  });

  setMarkerSelected(state.selectedId);
}

function fitToStores(stores) {
  const visibleStores = stores.filter(
    (store) => store.location.lat != null && store.location.lng != null,
  );

  if (!visibleStores.length) {
    map.setView([data.meta.map.center.lat, data.meta.map.center.lng], data.meta.map.zoom);
    return;
  }

  const bounds = L.latLngBounds(
    visibleStores.map((store) => [store.location.lat, store.location.lng]),
  );
  map.fitBounds(bounds.pad(0.1), { maxZoom: 16 });
}

function syncSummary(stores) {
  const visibleCount = stores.filter((store) => store.location.lat != null).length;
  resultsSummary.textContent = `${stores.length} 件 / 地図表示 ${visibleCount} 件`;
  resultsNote.textContent =
    visibleCount === stores.length
      ? "該当店舗はすべて地図に表示できます。"
      : `該当 ${stores.length} 件のうち ${visibleCount} 件を地図表示。座標未取得の店舗は一覧のみです。`;
}

function selectStore(storeId, options = {}) {
  state.selectedId = storeId;
  const store = storesById.get(storeId) ?? null;

  renderDetail(store);
  renderResults(getFilteredStores());
  setMarkerSelected(storeId);

  const marker = markersById.get(storeId);
  if (store && marker && options.panToMarker) {
    map.setView(marker.getLatLng(), Math.max(map.getZoom(), 15), {
      animate: true,
    });
  }

  if (store && marker && options.openPopup) {
    marker.openPopup();
  }

  if (options.switchToMapOnMobile && isMobileViewport()) {
    setFiltersOpen(false);
    setMobileView("map");
  }
}

function refresh({ fitBounds = false } = {}) {
  const stores = getFilteredStores();

  if (state.selectedId && !stores.some((store) => store.id === state.selectedId)) {
    state.selectedId = null;
  }

  syncSummary(stores);
  renderMarkers(stores);
  renderResults(stores);
  renderDetail(state.selectedId ? storesById.get(state.selectedId) : null);

  if (fitBounds) {
    fitToStores(stores);
  } else {
    setMarkerSelected(state.selectedId);
  }
}

function installEvents() {
  searchInput.addEventListener("input", (event) => {
    state.query = event.target.value;
    refresh();
  });

  categorySelect.addEventListener("change", (event) => {
    state.category = event.target.value;
    refresh({ fitBounds: true });
  });

  areaSelect.addEventListener("change", (event) => {
    state.area = event.target.value;
    refresh({ fitBounds: true });
  });

  sortSelect.addEventListener("change", (event) => {
    state.sortBy = event.target.value;
    refresh();
  });

  ticketTypeChips.addEventListener("click", (event) => {
    const button = event.target.closest("button[data-ticket-type]");
    if (!button) {
      return;
    }

    state.ticketType = button.dataset.ticketType;

    ticketTypeChips.querySelectorAll("button").forEach((chip) => {
      const active = chip === button;
      chip.classList.toggle("is-active", active);
      chip.setAttribute("aria-pressed", String(active));
    });

    refresh({ fitBounds: true });
  });

  resetButton.addEventListener("click", () => {
    state.query = "";
    state.ticketType = "all";
    state.category = "all";
    state.area = "all";
    state.sortBy = "area";
    state.selectedId = null;

    searchInput.value = "";
    categorySelect.value = "all";
    areaSelect.value = "all";
    sortSelect.value = "area";

    ticketTypeChips.querySelectorAll("button").forEach((chip) => {
      const active = chip.dataset.ticketType === "all";
      chip.classList.toggle("is-active", active);
      chip.setAttribute("aria-pressed", String(active));
    });

    markerLayer.eachLayer((layer) => layer.closePopup());
    refresh({ fitBounds: true });
  });

  fitButton.addEventListener("click", () => {
    fitToStores(getFilteredStores());
  });

  showMapButton?.addEventListener("click", () => {
    setFiltersOpen(false);
    setMobileView("map");
  });

  showListButton?.addEventListener("click", () => {
    setFiltersOpen(false);
    setMobileView("list");
  });

  toggleFiltersButton?.addEventListener("click", () => {
    const next = !document.body.classList.contains("filters-open");
    setFiltersOpen(next);
  });

  mobileScrim?.addEventListener("click", () => {
    setFiltersOpen(false);
  });

  window.addEventListener("resize", () => {
    if (isMobileViewport()) {
      if (
        !document.body.classList.contains("mobile-view-map") &&
        !document.body.classList.contains("mobile-view-list")
      ) {
        setMobileView("map");
      } else {
        syncMapSizeLater();
      }
    } else {
      setFiltersOpen(false);
      setMobileView("map");
    }
  });
}

function init() {
  totalStoresValue.textContent = String(data.meta.sourceCount);
  geocodedStoresValue.textContent = String(data.meta.geocodedCount);
  generatedAtValue.textContent = formatGeneratedAt(data.meta.generatedAt);

  populateSelect(categorySelect, data.meta.filters.categories, "すべての業種");
  populateSelect(areaSelect, data.meta.filters.areas, "すべての地域");
  buildTicketTypeChips();
  ensureMarkers();
  installEvents();
  setMobileView("map");
  refresh({ fitBounds: true });
}

init();
