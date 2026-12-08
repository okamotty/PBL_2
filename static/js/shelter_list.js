// ========================================
// 避難者：避難所リスト画面
// ========================================

// 一度に表示する件数（避難所が多いため）
const MAX_CARDS = 50;

const CROWDING_LABELS = {
    available: '空きあり',
    crowded: 'やや混雑',
    full: '満員',
    unknown: '未設定'
};

// 切り替えボタンごとの見出し
const MODE_TEXTS = {
    all: {
        title: 'おすすめ避難所',
        subtitle: '現在地・混雑度・指定避難所をもとに算出'
    },
    available: {
        title: '空きのある避難所',
        subtitle: '空きがある避難所を近い順に表示'
    },
    near: {
        title: '近くの避難所',
        subtitle: '現在地から近い順に表示'
    },
    recommend: {
        title: 'おすすめ避難所',
        subtitle: '現在地・混雑度・指定避難所をもとに算出'
    }
};

let shelterList = [];
let statusData = {};
let designatedId = null;

// おすすめ避難所のID（おすすめ順）
let recommendedIds = [];

// 現在地 { latitude, longitude }（取得できなければ null）
let currentPosition = null;
let locationState = 'loading'; // loading / ok / error

let mode = 'all';

// 検索ボックスの文字（比較用に整えたもの）
let searchText = '';

function escapeHTML(value) {
    return String(value ?? '').replace(/[&<>"']/g, char => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
    }[char]));
}

// 全角・半角や大文字・小文字の違い、空白を気にせず検索できるように整える
function normalizeText(value) {
    return String(value ?? '')
        .normalize('NFKC')
        .toLowerCase()
        .replace(/\s+/g, '');
}

function matchesSearch(shelter) {
    if (!searchText) return true;

    return normalizeText(shelter.shelter_name).includes(searchText) ||
        normalizeText(shelter.address).includes(searchText);
}

function getCrowding(commonId) {
    const status = statusData[commonId];
    return (status && status.crowding_class) || 'unknown';
}

function hasLocation(shelter) {
    return shelter.latitude != null && shelter.longitude != null;
}

// 2地点間の直線距離（メートル）
function calcDistance(lat1, lng1, lat2, lng2) {
    const toRad = degree => degree * Math.PI / 180;
    const dLat = toRad(lat2 - lat1);
    const dLng = toRad(lng2 - lng1);

    const a = Math.sin(dLat / 2) ** 2 +
        Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
        Math.sin(dLng / 2) ** 2;

    return 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function getDistance(shelter) {
    if (!currentPosition || !hasLocation(shelter)) return null;

    return calcDistance(
        currentPosition.latitude,
        currentPosition.longitude,
        Number(shelter.latitude),
        Number(shelter.longitude)
    );
}

function formatDistance(meters) {
    if (meters === null) return '';
    if (meters < 1000) return `${Math.round(meters / 10) * 10}m`;
    return `${(meters / 1000).toFixed(1)}km`;
}

function findShelter(commonId) {
    return shelterList.find(
        shelter => String(shelter.common_id) === String(commonId)
    );
}

// 空いている順（現在地が分からないときの並び）
const CROWDING_ORDER = { available: 0, crowded: 1, full: 2, unknown: 3 };

// 距離が近い順（距離が分からなければ空いている順 → 名前順）
function compareByDistance(a, b) {
    const da = getDistance(a);
    const db = getDistance(b);

    if (da !== null && db !== null && da !== db) return da - db;
    if (da === null && db !== null) return 1;
    if (da !== null && db === null) return -1;

    const byCrowding =
        CROWDING_ORDER[getCrowding(a.common_id)] -
        CROWDING_ORDER[getCrowding(b.common_id)];

    if (byCrowding !== 0) return byCrowding;

    return String(a.shelter_name || '').localeCompare(
        String(b.shelter_name || ''), 'ja'
    );
}

// ----- 画面の表示 -----

function getTag(commonId) {
    if (String(commonId) === String(designatedId)) {
        return { text: '指定避難所', className: 'is-designated' };
    }

    if (recommendedIds.includes(String(commonId))) {
        return { text: 'おすすめ', className: '' };
    }

    return null;
}

// 指定避難所 → おすすめ（おすすめ順）の並び
function getPriorityShelters() {
    const ids = [designatedId, ...recommendedIds].filter(Boolean);

    return ids
        .map(findShelter)
        .filter(Boolean);
}

// 切り替えボタンの条件で並べたうえで、検索の文字で絞り込む
function getShelters() {
    return getModeShelters().filter(matchesSearch);
}

function getModeShelters() {
    if (mode === 'recommend') {
        return getPriorityShelters();
    }

    if (mode === 'near') {
        return [...shelterList].sort(compareByDistance);
    }

    if (mode === 'available') {
        return shelterList
            .filter(shelter => getCrowding(shelter.common_id) === 'available')
            .sort(compareByDistance);
    }

    // 全て：指定避難所とおすすめを先頭に、残りは近い順
    const priority = getPriorityShelters();
    const priorityIds = new Set(priority.map(s => String(s.common_id)));
    const others = shelterList
        .filter(shelter => !priorityIds.has(String(shelter.common_id)))
        .sort(compareByDistance);

    return [...priority, ...others];
}

function buildCard(shelter) {
    const commonId = shelter.common_id;
    const crowding = getCrowding(commonId);
    const tag = getTag(commonId);
    const distance = formatDistance(getDistance(shelter));
    const url = `${MAP_URL}?id=${encodeURIComponent(commonId)}`;

    return `
        <li>
            <a class="list-card-link${tag ? ' is-highlight' : ''}"
               href="${escapeHTML(url)}"
               data-level="${crowding}">
                <span class="list-card-name">${escapeHTML(shelter.shelter_name || '名称不明')}</span>
                <span class="list-card-address">${escapeHTML(shelter.address || '')}</span>
                ${distance ? `<span class="list-card-distance">📍 ${distance}</span>` : ''}
                <span class="list-card-badge">${CROWDING_LABELS[crowding]}</span>
                ${tag ? `<span class="list-card-tag ${tag.className}">${tag.text}</span>` : ''}
                <span class="list-card-arrow" aria-hidden="true">›</span>
            </a>
        </li>
    `;
}

function getSubtitle() {
    const base = MODE_TEXTS[mode].subtitle;

    if (locationState === 'loading') {
        return '現在地を取得しています...';
    }

    if (locationState === 'error') {
        return mode === 'all' || mode === 'recommend'
            ? '現在地を取得できないため、おすすめと距離は表示できません'
            : '現在地を取得できないため、空いている順に表示しています';
    }

    return base;
}

function render() {
    const shelters = getShelters();
    const rawSearch = document.getElementById('list-search').value.trim();

    // 検索中は見出しを「検索結果」にする
    document.getElementById('list-title').textContent = searchText
        ? `「${rawSearch}」の検索結果（${shelters.length.toLocaleString()}件）`
        : MODE_TEXTS[mode].title;
    document.getElementById('list-subtitle').textContent = getSubtitle();
    const visible = shelters.slice(0, MAX_CARDS);

    document.getElementById('list-cards').innerHTML =
        visible.map(buildCard).join('');

    const message = document.getElementById('list-message');
    let emptyText = '';

    if (shelters.length === 0 && searchText) {
        emptyText = mode === 'all'
            ? `「${rawSearch}」に一致する避難所はありません。`
            : `「${rawSearch}」に一致する避難所はありません。` +
              '「全て」に切り替えると見つかるかもしれません。';
    } else if (shelters.length === 0) {
        emptyText = mode === 'available'
            ? '空きのある避難所が見つかりませんでした。'
            : '表示できる避難所がありません。';
    }

    message.textContent = emptyText;
    message.classList.toggle('hidden', !emptyText);

    const more = document.getElementById('list-more');
    more.textContent =
        `${shelters.length.toLocaleString()}件中 ${MAX_CARDS}件を表示中です。` +
        '検索で絞り込むか、地図からも探せます。';
    more.classList.toggle('hidden', shelters.length <= MAX_CARDS);

    renderDesignated();
}

// 上部の指定避難所の帯
function renderDesignated() {
    const shelter = findShelter(designatedId);
    const name = document.getElementById('designated-name');
    const status = document.getElementById('designated-status');
    const distanceText = document.getElementById('designated-distance');

    if (!shelter) {
        name.textContent = designatedId ? '読み込み中...' : '未登録';
        status.classList.add('hidden');
        distanceText.classList.add('hidden');
        return;
    }

    const crowding = getCrowding(shelter.common_id);
    name.textContent = shelter.shelter_name || '名称不明';

    status.textContent = CROWDING_LABELS[crowding];
    status.dataset.level = crowding;
    status.classList.remove('hidden');

    const distance = formatDistance(getDistance(shelter));
    distanceText.textContent = distance ? `📍 ${distance}` : '';
    distanceText.classList.toggle('hidden', !distance);
}

// ----- データの取得 -----

async function loadData() {
    const [sheltersResponse, statusResponse, designatedResponse] =
        await Promise.all([
            fetch('/api/shelters'),
            fetch('/api/status'),
            fetch('/api/designated-shelter')
        ]);

    if (!sheltersResponse.ok || !statusResponse.ok) {
        throw new Error('避難所情報を取得できませんでした。');
    }

    shelterList = await sheltersResponse.json();
    statusData = await statusResponse.json();

    if (designatedResponse.ok) {
        const designated = await designatedResponse.json();
        designatedId = designated.designated_shelter_id || null;
    }
}

// おすすめ避難所（サーバー側で、現在地・混雑度・指定避難所から算出）
async function loadRecommendations() {
    try {
        const response = await fetch('/api/recommend-shelters', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(currentPosition)
        });

        const data = await response.json().catch(() => null);

        if (!response.ok || !data || !data.success) {
            throw new Error((data && data.message) || 'おすすめを取得できませんでした。');
        }

        recommendedIds = (data.recommendations || [])
            .map(item => String(item.common_id));

    } catch (error) {
        console.error('おすすめ取得エラー:', error);
        recommendedIds = [];
    }
}

function getCurrentPosition() {
    return new Promise((resolve, reject) => {
        if (!navigator.geolocation) {
            reject(new Error('位置情報に対応していません。'));
            return;
        }

        navigator.geolocation.getCurrentPosition(
            position => resolve({
                latitude: position.coords.latitude,
                longitude: position.coords.longitude
            }),
            reject,
            { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 }
        );
    });
}

// 現在地が分かったら、距離とおすすめを反映する
async function useLocation(position) {
    currentPosition = position;
    locationState = 'ok';
    render();

    await loadRecommendations();
    render();
}

// ----- イベント -----

document.querySelectorAll('.list-chip').forEach(button => {
    button.addEventListener('click', () => {
        document.querySelectorAll('.list-chip').forEach(other => {
            const isActive = other === button;
            other.classList.toggle('active', isActive);
            other.setAttribute('aria-pressed', String(isActive));
        });

        mode = button.dataset.mode;
        render();
        window.scrollTo({ top: 0 });
    });
});

// 検索ボックス
const searchInput = document.getElementById('list-search');
const searchClear = document.getElementById('list-search-clear');

function applySearch() {
    searchText = normalizeText(searchInput.value);
    searchClear.classList.toggle('hidden', searchInput.value === '');
    render();
}

searchInput.addEventListener('input', applySearch);

// Enter（検索キー）でキーボードを閉じる
searchInput.addEventListener('keydown', event => {
    if (event.key === 'Enter') {
        event.preventDefault();
        searchInput.blur();
    }
});

searchClear.addEventListener('click', () => {
    searchInput.value = '';
    applySearch();
    searchInput.focus();
});

// ----- 初期表示 -----

(async function init() {
    try {
        await loadData();
        render();
    } catch (error) {
        console.error('読み込みエラー:', error);
        document.getElementById('list-message').textContent =
            '避難所情報を取得できませんでした。通信状況を確認してください。';
        return;
    }

    try {
        await useLocation(await getCurrentPosition());
    } catch (error) {
        console.warn('現在地を取得できませんでした:', error);
        locationState = 'error';
        render();
    }
})();
