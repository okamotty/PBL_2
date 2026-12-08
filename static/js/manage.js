
// 避難所情報を保存する配列
let shelterList = [];

// 避難所の管理情報を保存するオブジェクト
let statusData = {};

// 人数変更画面で編集中の避難所ID
let editingCommonId = null;

// 地図画面から人数変更に来た場合は、閉じたら地図へ戻る
const pageParams = new URLSearchParams(location.search);
const returnToMap = pageParams.get('back') === 'map';

// スマホ一覧の絞り込み・並び順
let spFilter = 'all';
let spSort = 'people';

// スマホ一覧に一度に表示する件数（多すぎると重くなるため）
const SP_MAX_CARDS = 50;

// 自動更新の間隔（ミリ秒）
const AUTO_RELOAD_MS = 30000;

// 避難所情報を取得（silent のときは「読み込み中」を出さない＝自動更新用）
async function loadShelters(options = {}) {
    const loading = document.getElementById('loading');

    if (!options.silent) {
        loading.textContent = '避難所情報を読み込んでいます...';
        loading.classList.remove('hidden');
    }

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

        loading.classList.add('hidden');

        showUpdatedTime(new Date());
        displayShelters();

    } catch (error) {
        console.error('読み込みエラー:', error);

        if (!options.silent) {
            loading.textContent =
                'データを取得できませんでした。サーバーを確認してください。';
            document.getElementById('sp-message').textContent =
                'データを取得できませんでした。サーバーを確認してください。';
        }
    }
}

// 一覧表を表示
function displayShelters() {
    const tbody = document.getElementById('shelter-table-body');
    const searchText = document
        .getElementById('search-input')
        .value.trim()
        .toLowerCase();

    tbody.innerHTML = '';

    const filteredShelters = shelterList.filter(shelter => {
        const name = String(shelter.shelter_name || '').toLowerCase();
        const address = String(shelter.address || '').toLowerCase();

        return name.includes(searchText) ||
            address.includes(searchText);
    });

    filteredShelters.forEach(shelter => {
        const commonId = shelter.common_id;

        const status = statusData[commonId] || {
            current_people: 0,
            capacity: 0,
            supplies_water: 0,
            supplies_food: 0,
            supplies_blanket: 0
        };

        const crowding = getCrowdingInfo(status);
        const suppliesUrl =
            '/manage/supplies?id=' + encodeURIComponent(commonId);

        const row = document.createElement('tr');

        // 物資不足度と配送優先度をパーセント表示に変換
        const supplyScoreText = status.supply_score == null
            ? "—"
            : `${(status.supply_score * 100).toFixed(1)}%`;

        const priorityText = status.priority == null
            ? "—"
            : `${(status.priority * 100).toFixed(1)}%`;

        row.innerHTML = `
            <td>${escapeHTML(shelter.shelter_name)}</td>

            <td>
                <span class="status ${crowding.className}">
                    ${crowding.label}
                </span>
            </td>

            <td>${supplyScoreText}</td>
            <td>${priorityText}</td>
            <td>${Number(status.current_people) || 0}人</td>
            <td>${Number(status.capacity) || 0}人</td>
            <td>${Number(status.supplies_water) || 0}L</td>
            <td>${Number(status.supplies_food) || 0}食</td>
            <td>${Number(status.supplies_blanket) || 0}枚</td>

            <td class="action-cell">
                <button
                    type="button"
                    class="edit-button"
                    data-id="${escapeHTML(commonId)}">
                    人数変更
                </button>
                <a class="supplies-link" href="${escapeHTML(suppliesUrl)}">
                    物資更新
                </a>
            </td>
        `;

        tbody.appendChild(row);
    });

    updateSummary();
    renderCards();
}

// 上部の集計情報を更新
function updateSummary() {
    let totalPeople = 0;
    let fullCount = 0;

    shelterList.forEach(shelter => {
        const status = statusData[shelter.common_id] || {};
        const people = Number(status.current_people) || 0;

        totalPeople += people;

        if (getCrowdingInfo(status).className === 'full') {
            fullCount++;
        }
    });

    document.getElementById('shelter-count').textContent =
        shelterList.length.toLocaleString();

    document.getElementById('people-count').textContent =
        totalPeople.toLocaleString();

    document.getElementById('full-count').textContent =
        fullCount.toLocaleString();
}

// 人数変更画面を開く
function openPeopleModal(commonId) {
    const shelter = shelterList.find(
        item => String(item.common_id) === String(commonId)
    );

    if (!shelter) return;

    const status = statusData[shelter.common_id] || {};
    const people = Number(status.current_people) || 0;
    const capacity = Number(status.capacity) || 0;
    const crowding = getCrowdingInfo(status);
    const rate = getUsageRate(status);

    editingCommonId = shelter.common_id;

    document.getElementById('people-current-card').dataset.level =
        crowding.className;

    document.getElementById('people-shelter-name').textContent =
        shelter.shelter_name || '名称不明';

    const badge = document.getElementById('people-badge');
    badge.textContent = crowding.label;
    badge.dataset.level = crowding.className;

    document.getElementById('people-current-count').textContent =
        people.toLocaleString();

    document.getElementById('people-capacity-text').textContent =
        capacity > 0
            ? `/ ${capacity.toLocaleString()}人`
            : '/ 収容人数未設定';

    document.getElementById('people-meter-fill').style.width =
        `${Math.min(rate ?? 0, 100)}%`;

    document.getElementById('people-rate').textContent =
        rate === null ? '—' : `${rate}%`;

    document.getElementById('people-input').value = people;
    document.getElementById('people-capacity-input').value = capacity;

    document.getElementById('people-modal').classList.remove('hidden');
    document.body.classList.add('modal-open');
}

// 人数変更画面を閉じる
function closePeopleModal() {
    // 地図画面から来た場合は、同じ避難所を選んだ状態で地図へ戻る
    if (returnToMap && editingCommonId !== null) {
        location.href =
            '/manage/map?id=' + encodeURIComponent(editingCommonId);
        return;
    }

    editingCommonId = null;
    document.getElementById('people-modal').classList.add('hidden');
    document.body.classList.remove('modal-open');
}

// ボタンで避難者数を増減（0未満にはしない）
function stepPeople(amount) {
    const input = document.getElementById('people-input');
    const current = parseNonNegativeInt(input.value) ?? 0;

    input.value = Math.max(0, current + amount);
}

// 避難者数・収容人数を更新
async function savePeople() {
    if (editingCommonId === null) return;

    const people = parseNonNegativeInt(
        document.getElementById('people-input').value
    );
    const capacity = parseNonNegativeInt(
        document.getElementById('people-capacity-input').value
    );

    if (people === null || capacity === null) {
        alert('避難者数と収容人数には0以上の整数を入力してください。');
        return;
    }

    const commonId = editingCommonId;
    const saveButton = document.getElementById('people-save');
    saveButton.disabled = true;
    saveButton.textContent = '更新中...';

    try {
        await updateShelterStatus(commonId, {
            current_people: people,
            capacity: capacity
        });

        // 画面上の管理情報も更新
        statusData[commonId] = {
            ...statusData[commonId],
            current_people: people,
            capacity: capacity
        };

        displayShelters();
        closePeopleModal();

        alert('避難者数を更新しました！');

    } catch (error) {
        console.error('更新エラー:', error);
        alert('更新できませんでした。サーバーを確認してください。');

    } finally {
        saveButton.disabled = false;
        saveButton.textContent = '変更を確定する';
    }
}

// 各ボタンのイベント設定
document.getElementById('search-input').addEventListener(
    'input',
    displayShelters
);

document.getElementById('reload-button').addEventListener(
    'click',
    loadShelters
);

// 一覧の「人数変更」ボタン
document.getElementById('shelter-table-body').addEventListener(
    'click',
    function (event) {
        const button = event.target.closest('.edit-button');

        if (button) {
            openPeopleModal(button.dataset.id);
        }
    }
);

// 人数変更画面のボタン
document.getElementById('people-modal').addEventListener(
    'click',
    function (event) {
        // 背景をクリックしたら閉じる
        if (event.target === this) {
            closePeopleModal();
            return;
        }

        if (event.target.closest('[data-close-people]')) {
            closePeopleModal();
            return;
        }

        const stepButton = event.target.closest('[data-step]');

        if (stepButton) {
            stepPeople(Number(stepButton.dataset.step));
        }
    }
);

document.getElementById('people-save').addEventListener(
    'click',
    savePeople
);

// Escキーで人数変更画面を閉じる
document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape' && editingCommonId !== null) {
        closePeopleModal();
    }
});

// ===== スマホ：避難所一覧（3a） =====

// 物資の状態を短く表す言葉
const SUPPLY_LEVEL_LABELS = {
    ok: '十分',
    warn: 'やや不足',
    danger: '不足'
};

// 色の重さ（大きいほど注意が必要）
const LEVEL_WEIGHT = { none: 0, ok: 1, warn: 2, danger: 3 };

const CROWDING_TO_LEVEL = {
    unknown: 'none',
    available: 'ok',
    crowded: 'warn',
    full: 'danger'
};

function formatDateTime(date) {
    const pad = number => String(number).padStart(2, '0');

    return `${date.getFullYear()}/${pad(date.getMonth() + 1)}/` +
        `${pad(date.getDate())}  ${pad(date.getHours())}:` +
        `${pad(date.getMinutes())}`;
}

function showUpdatedTime(date) {
    document.getElementById('sp-updated').textContent =
        `最終更新: ${formatDateTime(date)}  |  自動更新: 30秒ごと`;
}

// 避難所1件分の状態（混雑・物資）をまとめて計算
function getShelterCondition(shelter) {
    const status = statusData[shelter.common_id] || {};
    const people = Number(status.current_people) || 0;
    const capacity = Number(status.capacity) || 0;
    const crowding = getCrowdingInfo(status);
    const rate = getUsageRate(status);

    const supplies = SUPPLY_ITEMS.map(item => ({
        item,
        result: calcSupply(
            item,
            Number(status[item.field]) || 0,
            people,
            item.defaultDays
        )
    }));

    // いちばん状態が悪い物資の段階
    const supplyLevel = supplies.reduce(
        (worst, { result }) =>
            LEVEL_WEIGHT[result.level] > LEVEL_WEIGHT[worst]
                ? result.level
                : worst,
        'none'
    );

    // その段階の物資のうち、いちばん残日数が少ないもの（「残○日」に表示）
    let minDays = null;

    supplies.forEach(({ result }) => {
        if (result.remainingDays === null) return;
        if (result.level !== supplyLevel) return;

        if (minDays === null || result.remainingDays < minDays) {
            minDays = result.remainingDays;
        }
    });

    const minLevel = supplyLevel;

    const crowdingLevel = CROWDING_TO_LEVEL[crowding.className];

    return {
        people,
        capacity,
        crowding,
        rate,
        supplies,
        minDays,
        minLevel,
        supplyLevel,
        barLevel: LEVEL_WEIGHT[supplyLevel] > LEVEL_WEIGHT[crowdingLevel]
            ? supplyLevel
            : crowdingLevel,
        hasShortage: supplyLevel === 'warn' || supplyLevel === 'danger',
        isAlert: crowding.className === 'full' || supplyLevel === 'danger'
    };
}

// 絞り込みの条件
function matchesFilter(condition) {
    switch (spFilter) {
        case 'near-full':
            return condition.rate !== null && condition.rate >= 90;
        case 'shortage':
            return condition.hasShortage;
        case 'spare':
            return condition.crowding.className === 'available' &&
                !condition.hasShortage;
        default:
            return true;
    }
}

// 並び順（nullは最後）
function compareCards(a, b) {
    const byNullable = (x, y, ascending) => {
        if (x === null && y === null) return 0;
        if (x === null) return 1;
        if (y === null) return -1;
        return ascending ? x - y : y - x;
    };

    let result = 0;

    if (spSort === 'supplies') {
        // 不足の段階が重い順 → 残日数が少ない順
        result =
            LEVEL_WEIGHT[b.condition.supplyLevel] -
                LEVEL_WEIGHT[a.condition.supplyLevel] ||
            byNullable(a.condition.minDays, b.condition.minDays, true);
    } else if (spSort === 'crowding') {
        result = byNullable(a.condition.rate, b.condition.rate, false);
    }

    return result ||
        b.condition.people - a.condition.people ||
        String(a.shelter.shelter_name || '').localeCompare(
            String(b.shelter.shelter_name || ''), 'ja'
        );
}

function buildCard({ shelter, condition }) {
    const commonId = shelter.common_id;
    const suppliesUrl =
        '/manage/supplies?id=' + encodeURIComponent(commonId);

    const peopleText = condition.capacity > 0
        ? `${condition.people.toLocaleString()} / ` +
          `${condition.capacity.toLocaleString()}人`
        : `${condition.people.toLocaleString()}人 / 収容人数未設定`;

    const suppliesText = condition.people > 0
        ? condition.supplies.map(({ item, result }) =>
            `${item.label.charAt(0)}:${SUPPLY_LEVEL_LABELS[result.level]}`
        ).join('  ')
        : '避難者なし';

    const dangerItems = condition.supplies
        .filter(({ result }) => result.level === 'danger')
        .map(({ item }) => item.label);

    let note = '';

    if (dangerItems.length > 0) {
        note = `<span class="sp-card-note danger">⚡ ${escapeHTML(dangerItems.join('・'))}が不足しています</span>`;
    } else if (condition.supplyLevel === 'ok') {
        note = '<span class="sp-card-note ok">⚡ 物資は十分あります</span>';
    }

    const days = condition.minDays === null
        ? ''
        : `<span class="sp-days" data-level="${condition.minLevel}">残${condition.minDays.toLocaleString()}日</span>`;

    return `
        <li class="sp-card${condition.isAlert ? ' is-alert' : ''}"
            data-level="${condition.crowding.className}"
            data-bar="${condition.barLevel}">
            <button type="button"
                    class="sp-card-main"
                    data-id="${escapeHTML(commonId)}"
                    aria-label="${escapeHTML(shelter.shelter_name || '名称不明')}の人数を変更">
                <span class="sp-card-name">${escapeHTML(shelter.shelter_name || '名称不明')}</span>
                <span class="sp-badge" data-level="${condition.crowding.className}">${condition.crowding.label}</span>
                <span class="sp-card-people">${peopleText}</span>
                <span class="sp-card-meter"><span style="width: ${Math.min(condition.rate ?? 0, 100)}%"></span></span>
                ${days}
                <span class="sp-card-supplies">${suppliesText}</span>
                ${note}
            </button>
            <a class="sp-card-supply-link${condition.supplyLevel === 'danger' ? ' is-danger' : ''}"
               href="${escapeHTML(suppliesUrl)}">物資<br>更新</a>
        </li>
    `;
}

// スマホ用のカード一覧を表示
function renderCards() {
    const searchText = document
        .getElementById('sp-search')
        .value.trim()
        .toLowerCase();

    const all = shelterList.map(shelter => ({
        shelter,
        condition: getShelterCondition(shelter)
    }));

    // 上部の集計
    const attention = all.filter(({ condition }) =>
        condition.crowding.className === 'crowded' ||
        condition.crowding.className === 'full' ||
        condition.hasShortage
    ).length;

    document.getElementById('sp-count-all').textContent =
        `${all.length.toLocaleString()}件`;
    document.getElementById('sp-count-attention').textContent =
        `${attention.toLocaleString()}件`;
    document.getElementById('sp-count-normal').textContent =
        `${(all.length - attention).toLocaleString()}件`;

    const cards = all
        .filter(({ shelter }) => {
            const name = String(shelter.shelter_name || '').toLowerCase();
            const address = String(shelter.address || '').toLowerCase();

            return name.includes(searchText) || address.includes(searchText);
        })
        .filter(({ condition }) => matchesFilter(condition))
        .sort(compareCards);

    const visible = cards.slice(0, SP_MAX_CARDS);

    document.getElementById('sp-cards').innerHTML =
        visible.map(buildCard).join('');

    document.getElementById('sp-result-count').textContent =
        `${cards.length.toLocaleString()}件`;

    const message = document.getElementById('sp-message');
    message.textContent = cards.length === 0
        ? '条件に合う避難所がありません。'
        : '';
    message.classList.toggle('hidden', cards.length > 0);

    const more = document.getElementById('sp-more');
    more.textContent =
        `${cards.length.toLocaleString()}件中 ${SP_MAX_CARDS}件を表示中。` +
        '検索や絞り込みで探してください。';
    more.classList.toggle('hidden', cards.length <= SP_MAX_CARDS);
}

// 絞り込み・並び順のボタン
function setupChipGroup(selector, onSelect) {
    document.querySelectorAll(selector).forEach(button => {
        button.addEventListener('click', () => {
            document.querySelectorAll(selector).forEach(other => {
                const isActive = other === button;
                other.classList.toggle('active', isActive);
                other.setAttribute('aria-pressed', String(isActive));
            });

            onSelect(button);
            renderCards();
        });
    });
}

setupChipGroup('.sp-filter', button => {
    spFilter = button.dataset.filter;
});

setupChipGroup('.sp-sort', button => {
    spSort = button.dataset.sort;
});

document.getElementById('sp-search').addEventListener('input', renderCards);

// カードをタップしたら人数変更画面を開く
document.getElementById('sp-cards').addEventListener('click', event => {
    const card = event.target.closest('.sp-card-main');

    if (card) openPeopleModal(card.dataset.id);
});

// 30秒ごとに最新の情報を読み込む（人数変更中・画面が裏にあるときは止める）
setInterval(() => {
    if (editingCommonId !== null || document.hidden) return;

    loadShelters({ silent: true });
}, AUTO_RELOAD_MS);

// 初期表示（?edit=避難所ID があれば人数変更画面を開く）
loadShelters().then(() => {
    const editId = pageParams.get('edit');

    if (editId) openPeopleModal(editId);
});
