
// ========================================
// 全避難所の避難状況（地図）画面
// ========================================

// 物資の入力欄と、データベースの列名の対応
const SUPPLY_FIELDS = [
    { inputId: 'detail-water', field: 'supplies_water', label: '水' },
    { inputId: 'detail-food', field: 'supplies_food', label: '食料' },
    { inputId: 'detail-blanket', field: 'supplies_blanket', label: '毛布' }
];

let shelterList = [];
let statusData = {};

// 避難所ID → 地図のマーカー
const markers = new Map();

let selectedId = null;

// スマホ表示かどうか（theme.css の .sp-only と同じ幅）
const spMedia = window.matchMedia('(max-width: 700px)');

// スマホで地図のマーカーをタップしたときに出すカード
const spPopup = L.popup({
    className: 'sp-popup-wrap',
    closeButton: false,
    offset: [0, -26],
    autoPanPadding: [16, 16]
});

// ----- 地図の初期設定（避難者用の地図画面と同じ国土地理院タイル） -----
const map = L.map('map', { zoomControl: true })
    .setView([35.1815, 136.9064], 12);

L.tileLayer(
    'https://cyberjapandata.gsi.go.jp/xyz/std/{z}/{x}/{y}.png',
    {
        attribution:
            '<a href="https://maps.gsi.go.jp/development/ichiran.html">国土地理院</a>',
        updateWhenZooming: false,
        updateWhenIdle: true,
        keepBuffer: 2
    }
).addTo(map);

// ----- 共通の小さな関数 -----
function getStatus(commonId) {
    return statusData[commonId] || {};
}

function getPeople(commonId) {
    return Number(getStatus(commonId).current_people) || 0;
}

function findShelter(commonId) {
    return shelterList.find(
        shelter => String(shelter.common_id) === String(commonId)
    );
}

function hasLocation(shelter) {
    return shelter.latitude != null && shelter.longitude != null;
}

function formatDateTime(value) {
    const date = new Date(value);

    if (Number.isNaN(date.getTime())) return '';

    const pad = number => String(number).padStart(2, '0');

    return `${date.getFullYear()}/${pad(date.getMonth() + 1)}/` +
        `${pad(date.getDate())} ${pad(date.getHours())}:` +
        `${pad(date.getMinutes())}`;
}

// ----- データの読み込み -----
async function loadData() {
    const message = document.getElementById('list-message');

    try {
        const [sheltersResponse, statusResponse] = await Promise.all([
            fetch('/api/shelters'),
            fetch('/api/status')
        ]);

        if (!sheltersResponse.ok || !statusResponse.ok) {
            throw new Error('データを取得できませんでした。');
        }

        shelterList = await sheltersResponse.json();
        statusData = await statusResponse.json();

        // 避難者が多い順に並べる（同数なら名前順）
        shelterList.sort((a, b) =>
            getPeople(b.common_id) - getPeople(a.common_id) ||
            String(a.shelter_name || '').localeCompare(
                String(b.shelter_name || ''), 'ja'
            )
        );

        message.classList.add('hidden');

        renderList();
        renderMarkers();

        const requestedId = new URLSearchParams(location.search).get('id');

        if (requestedId && findShelter(requestedId)) {
            selectShelter(requestedId, { pan: true });
        }

    } catch (error) {
        console.error('読み込みエラー:', error);
        message.textContent =
            'データを取得できませんでした。サーバーを確認してください。';
    }
}

// ----- 左：一覧 -----
function renderList() {
    const list = document.getElementById('shelter-list');
    const searchText = document
        .getElementById('list-search')
        .value.trim()
        .toLowerCase();

    const shelters = shelterList.filter(shelter => {
        const name = String(shelter.shelter_name || '').toLowerCase();
        const address = String(shelter.address || '').toLowerCase();

        return name.includes(searchText) || address.includes(searchText);
    });

    list.innerHTML = shelters.map(shelter => {
        const commonId = shelter.common_id;
        const crowding = getCrowdingInfo(getStatus(commonId));
        const isSelected = String(commonId) === String(selectedId);

        return `
            <li>
                <button type="button"
                        class="ov-item${isSelected ? ' selected' : ''}"
                        data-id="${escapeHTML(commonId)}"
                        data-level="${crowding.className}"
                        aria-pressed="${isSelected}">
                    <span class="ov-dot"></span>
                    <span class="ov-item-name">${escapeHTML(shelter.shelter_name || '名称不明')}</span>
                    <span class="ov-item-status">${crowding.label}</span>
                    <span class="ov-item-count">${getPeople(commonId).toLocaleString()}人</span>
                </button>
            </li>
        `;
    }).join('');

    document.getElementById('list-count').textContent =
        searchText
            ? `（${shelters.length.toLocaleString()} / ${shelterList.length.toLocaleString()}件）`
            : `（${shelterList.length.toLocaleString()}件）`;
}

function markSelectedInList() {
    document.querySelectorAll('.ov-item').forEach(item => {
        const isSelected = item.dataset.id === String(selectedId);
        item.classList.toggle('selected', isSelected);
        item.setAttribute('aria-pressed', String(isSelected));
    });
}

// ----- 中央：地図のマーカー -----
function createMarkerIcon(shelter) {
    const commonId = shelter.common_id;
    const crowding = getCrowdingInfo(getStatus(commonId));
    const people = getPeople(commonId);
    const isSelected = String(commonId) === String(selectedId);
    const isEmpty = people === 0 && !isSelected;

    const classes = ['ov-marker'];
    if (isEmpty) classes.push('is-empty');
    if (isSelected) classes.push('is-selected');

    // 避難所名は、タップして選択したときだけ表示する
    const label = isSelected
        ? `<span class="ov-marker-label">${escapeHTML(shelter.shelter_name || '名称不明')}</span>`
        : '';

    return L.divIcon({
        className: 'ov-marker-icon',
        html: `
            <div class="${classes.join(' ')}" data-level="${crowding.className}">
                <span class="ov-pin">${isEmpty ? '' : `${people.toLocaleString()}人`}</span>
                ${label}
            </div>
        `,
        iconSize: [0, 0],
        iconAnchor: [0, 0]
    });
}

function getZIndex(commonId) {
    if (String(commonId) === String(selectedId)) return 1000;
    return getPeople(commonId) > 0 ? 100 : 0;
}

function renderMarkers() {
    const bounds = [];

    shelterList.forEach(shelter => {
        if (!hasLocation(shelter)) return;

        const latlng = [shelter.latitude, shelter.longitude];
        bounds.push(latlng);

        const marker = L.marker(latlng, {
            icon: createMarkerIcon(shelter),
            zIndexOffset: getZIndex(shelter.common_id),
            title: shelter.shelter_name || '名称不明',
            keyboard: false
        }).addTo(map);

        marker.on('click', () => {
            selectShelter(shelter.common_id, { scrollList: true });
        });

        markers.set(String(shelter.common_id), marker);
    });

    if (bounds.length > 0) {
        map.fitBounds(bounds, { padding: [40, 40], maxZoom: 15 });
    }
}

function refreshMarker(commonId) {
    const marker = markers.get(String(commonId));
    const shelter = findShelter(commonId);

    if (!marker || !shelter) return;

    marker.setIcon(createMarkerIcon(shelter));
    marker.setZIndexOffset(getZIndex(commonId));
}

// ----- 避難所の選択 -----
function selectShelter(commonId, options = {}) {
    const shelter = findShelter(commonId);

    if (!shelter) return;

    const previousId = selectedId;
    selectedId = shelter.common_id;

    if (previousId !== null) refreshMarker(previousId);
    refreshMarker(selectedId);
    markSelectedInList();
    showDetail();

    if (options.pan && hasLocation(shelter)) {
        map.setView(
            [shelter.latitude, shelter.longitude],
            Math.max(map.getZoom(), 15)
        );
    }

    if (options.scrollList) {
        const item = document.querySelector(
            `.ov-item[data-id="${CSS.escape(String(selectedId))}"]`
        );

        if (item) item.scrollIntoView({ block: 'nearest' });
    }

    const url = new URL(location.href);
    url.searchParams.set('id', selectedId);
    history.replaceState(null, '', url);

    updateSuppliesLink();
    updateSpPeopleLinks();

    if (spMedia.matches && hasLocation(shelter)) {
        openSpPopup(shelter);
    }
}

// スマホ：人数変更画面（一覧画面の人数変更）へのURL。閉じたら地図へ戻る
function getPeopleEditUrl(commonId) {
    const listUrl = document.getElementById('sp-people-fab').dataset.listUrl;

    return `${listUrl}?edit=${encodeURIComponent(commonId)}&back=map`;
}

// 右下の「人数更新」ボタンは、選択中の避難所の人数変更を開く
function updateSpPeopleLinks() {
    const fab = document.getElementById('sp-people-fab');

    fab.href = selectedId === null
        ? fab.dataset.listUrl
        : getPeopleEditUrl(selectedId);
}

// スマホ：選択した避難所のカードを地図上に表示
function openSpPopup(shelter) {
    const status = getStatus(shelter.common_id);
    const people = getPeople(shelter.common_id);
    const capacity = Number(status.capacity) || 0;
    const crowding = getCrowdingInfo(status);

    const peopleText = capacity > 0
        ? `${people.toLocaleString()} / ${capacity.toLocaleString()}人`
        : `${people.toLocaleString()}人`;

    spPopup
        .setLatLng([shelter.latitude, shelter.longitude])
        .setContent(`
            <div class="sp-popup" data-level="${crowding.className}">
                <div class="sp-popup-top">
                    <span class="sp-popup-name">${escapeHTML(shelter.shelter_name || '名称不明')}</span>
                    <span class="sp-popup-badge">${crowding.label}</span>
                </div>
                <p class="sp-popup-people">${peopleText}</p>
                <a class="sp-popup-button"
                   href="${escapeHTML(getPeopleEditUrl(shelter.common_id))}">人数を変更する →</a>
            </div>
        `)
        .openOn(map);
}

// 「物資管理」タブを押したら、選択中の避難所が選ばれた状態で開くようにする
function updateSuppliesLink() {
    const link = document.getElementById('nav-supplies');
    const baseUrl = link.dataset.baseUrl;

    link.href = selectedId === null
        ? baseUrl
        : `${baseUrl}?id=${encodeURIComponent(selectedId)}`;
}

// ----- 右：詳細 -----
function showDetail() {
    const shelter = findShelter(selectedId);

    if (!shelter) return;

    const status = getStatus(selectedId);
    const people = getPeople(selectedId);
    const capacity = Number(status.capacity) || 0;
    const crowding = getCrowdingInfo(status);
    const rate = getUsageRate(status);

    document.getElementById('detail-empty').classList.add('hidden');
    document.getElementById('detail-body').classList.remove('hidden');

    document.getElementById('detail-name').textContent =
        shelter.shelter_name || '名称不明';

    document.getElementById('detail-badge').dataset.level =
        crowding.className;
    document.getElementById('detail-badge-text').textContent =
        crowding.label;

    document.getElementById('detail-people').textContent =
        `現在人数：${people.toLocaleString()}人 / ` +
        (capacity > 0
            ? `定員${capacity.toLocaleString()}人`
            : '定員未設定') +
        (rate === null ? '' : `（${rate}%）`);

    const meter = document.getElementById('detail-meter');
    meter.parentElement.dataset.level = crowding.className;
    meter.style.width = `${Math.min(rate ?? 0, 100)}%`;

    SUPPLY_FIELDS.forEach(item => {
        const input = document.getElementById(item.inputId);
        input.value = Number(status[item.field]) || 0;
        input.removeAttribute('aria-invalid');
    });

    setMessage('');
    showUpdatedAt(status.updated_at);
}

// 最終更新日時（データベースに updated_at 列がある場合だけ表示）
function showUpdatedAt(value) {
    const text = value ? formatDateTime(value) : '';

    document.getElementById('detail-updated').textContent =
        text ? `最終更新: ${text}` : '';
}

function setMessage(text, type) {
    const message = document.getElementById('detail-message');
    message.textContent = text;
    message.className = 'ov-message' + (type ? ` ${type}` : '');
}

async function saveSupplies() {
    if (selectedId === null) return;

    const fields = {};

    for (const item of SUPPLY_FIELDS) {
        const input = document.getElementById(item.inputId);
        const value = parseNonNegativeInt(input.value);

        input.setAttribute('aria-invalid', String(value === null));

        if (value === null) {
            setMessage(
                `${item.label}には0以上の整数を入力してください。`,
                'error'
            );
            input.focus();
            return;
        }

        fields[item.field] = value;
    }

    const commonId = selectedId;
    const button = document.getElementById('detail-save');
    button.disabled = true;
    button.textContent = '更新中...';
    setMessage('');

    try {
        const result = await updateShelterStatus(commonId, fields);
        const saved = Array.isArray(result.data) ? result.data[0] : null;

        statusData[commonId] = {
            ...statusData[commonId],
            ...fields,
            ...(saved || {})
        };

        if (String(selectedId) === String(commonId)) {
            setMessage('物資情報を更新しました。', 'success');
            showUpdatedAt(statusData[commonId].updated_at);
        }

    } catch (error) {
        console.error('更新エラー:', error);
        setMessage('更新できませんでした。サーバーを確認してください。', 'error');

    } finally {
        button.disabled = false;
        button.textContent = '物資を更新する';
    }
}

// ----- イベント -----
document.getElementById('shelter-list').addEventListener(
    'click',
    event => {
        const item = event.target.closest('.ov-item');

        if (item) selectShelter(item.dataset.id, { pan: true });
    }
);

document.getElementById('list-search').addEventListener(
    'input',
    renderList
);

document.getElementById('detail-save').addEventListener(
    'click',
    saveSupplies
);

loadData();
