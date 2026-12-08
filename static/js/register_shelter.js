// 指定避難所の登録画面

// 一度に表示する件数（避難所が多いため、検索で絞り込んでもらう）
const MAX_VISIBLE = 50;

const CROWDING_LABELS = {
    available: '空きあり',
    crowded: 'やや混雑',
    full: '満員',
    unknown: '未設定'
};

let shelterOptions = [];
let crowdingMap = {};
let selectedId = null;

function escapeHTML(value) {
    return String(value ?? '').replace(/[&<>"']/g, function (char) {
        return {
            '&': '&amp;',
            '<': '&lt;',
            '>': '&gt;',
            '"': '&quot;',
            "'": '&#39;'
        }[char];
    });
}

function getCrowding(commonId) {
    const status = crowdingMap[commonId] || {};
    return status.crowding_class || 'unknown';
}

function setMessage(text) {
    document.getElementById('shelter-message').textContent = text;
}

async function loadShelters() {
    const note = document.getElementById('shelter-note');

    try {
        const [optionsResponse, statusResponse, designatedResponse] =
            await Promise.all([
                fetch('/api/shelter-options'),
                fetch('/api/status'),
                fetch('/api/designated-shelter')
            ]);

        if (!optionsResponse.ok || !statusResponse.ok) {
            throw new Error('避難所一覧を取得できませんでした。');
        }

        shelterOptions = await optionsResponse.json();
        crowdingMap = await statusResponse.json();

        shelterOptions.sort((a, b) =>
            String(a.shelter_name || '').localeCompare(
                String(b.shelter_name || ''), 'ja'
            )
        );

        // すでに登録済みなら、その避難所を選んだ状態にする
        if (designatedResponse.ok) {
            const designated = await designatedResponse.json();

            if (designated.designated_shelter_id) {
                selectedId = String(designated.designated_shelter_id);
            }
        }

        renderOptions();
        updateSubmit();

    } catch (error) {
        console.error(error);
        note.textContent =
            '避難所一覧を取得できませんでした。時間をおいて再度お試しください。';
    }
}

function renderOptions() {
    const list = document.getElementById('shelter-options');
    const note = document.getElementById('shelter-note');
    const keyword = document
        .getElementById('shelter-search')
        .value.trim()
        .toLowerCase();

    let matches = shelterOptions.filter(shelter => {
        const name = String(shelter.shelter_name || '').toLowerCase();
        const address = String(shelter.address || '').toLowerCase();

        return name.includes(keyword) || address.includes(keyword);
    });

    // 選択中の避難所は、検索していないときは先頭に出す
    if (!keyword && selectedId !== null) {
        matches = [
            ...matches.filter(item => String(item.common_id) === selectedId),
            ...matches.filter(item => String(item.common_id) !== selectedId)
        ];
    }

    const visible = matches.slice(0, MAX_VISIBLE);

    list.innerHTML = visible.map(shelter => {
        const commonId = String(shelter.common_id);
        const level = getCrowding(commonId);
        const isSelected = commonId === selectedId;

        return `
            <li>
                <button type="button"
                        class="shelter-option"
                        role="radio"
                        aria-checked="${isSelected}"
                        data-id="${escapeHTML(commonId)}"
                        data-level="${level}">
                    <span class="option-dot"></span>
                    <img class="option-check" src="${escapeHTML(CHECK_ICON_URL)}"
                         width="16" height="16" alt="">
                    <span class="option-name">${escapeHTML(shelter.shelter_name || '名称不明')}</span>
                    <span class="option-address">${escapeHTML(shelter.address || '')}</span>
                    <span class="option-status">${CROWDING_LABELS[level]}</span>
                </button>
            </li>
        `;
    }).join('');

    if (matches.length === 0) {
        note.textContent = '該当する避難所が見つかりません。';
    } else if (matches.length > MAX_VISIBLE) {
        note.textContent =
            `${matches.length.toLocaleString()}件中 ${MAX_VISIBLE}件を表示中。` +
            '避難所名や住所で絞り込んでください。';
    } else {
        note.textContent = `${matches.length.toLocaleString()}件`;
    }
}

function selectShelter(commonId) {
    selectedId = String(commonId);

    document.querySelectorAll('.shelter-option').forEach(option => {
        option.setAttribute(
            'aria-checked',
            String(option.dataset.id === selectedId)
        );
    });

    setMessage('');
    updateSubmit();
}

function updateSubmit() {
    document.getElementById('shelter-submit').disabled = selectedId === null;
}

async function saveShelter() {
    if (selectedId === null) {
        setMessage('避難所を選択してください。');
        return;
    }

    const button = document.getElementById('shelter-submit');
    button.disabled = true;
    button.textContent = '登録中...';

    try {
        const response = await fetch('/api/designated-shelter', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ common_id: selectedId })
        });

        const data = await response.json().catch(() => ({}));

        if (!response.ok || !data.success) {
            throw new Error(data.message || '登録に失敗しました。');
        }

        // 登録できたら地図画面へ
        location.href = MAP_URL;

    } catch (error) {
        console.error(error);
        setMessage(error.message);
        button.disabled = false;
        button.textContent = '登録して地図を見る →';
    }
}

document.getElementById('shelter-options').addEventListener(
    'click',
    event => {
        const option = event.target.closest('.shelter-option');

        if (option) selectShelter(option.dataset.id);
    }
);

document.getElementById('shelter-search').addEventListener(
    'input',
    renderOptions
);

document.getElementById('shelter-submit').addEventListener(
    'click',
    saveShelter
);

loadShelters();
