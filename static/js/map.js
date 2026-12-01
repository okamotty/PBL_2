// ========================================
// 地図の初期設定
// ========================================

// 名古屋市付近を中心に地図を初期化
const map = L.map('map').setView([35.1815, 136.9064], 13);

// おすすめ避難所の判定に使用するデータ
let shelterData = [];
let shelterStatusData = {};

// 国土地理院の地図タイルを表示
L.tileLayer(
    'https://cyberjapandata.gsi.go.jp/xyz/std/{z}/{x}/{y}.png',
    {
        attribution:
            '<a href="https://maps.gsi.go.jp/development/ichiran.html">国土地理院</a>',

        // 拡大・縮小中はタイルの更新を抑える
        updateWhenZooming: false,

        // 地図の移動が落ち着いてからタイルを更新する
        updateWhenIdle: true,

        // 現在の表示範囲の周辺タイルも保持する
        keepBuffer: 2
    }
).addTo(map);


// ========================================
// HTML表示用の文字列変換
// ========================================

// データにHTMLタグなどが含まれていても、
// HTMLとして実行されないようにする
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


// ========================================
// 避難所データの取得
// ========================================

async function loadShelters() {
    const loading = document.getElementById('loading');

    try {
        // Supabaseから避難所情報と現在の状況を取得
        const [sheltersResponse, statusResponse] = await Promise.all([
            fetch('/api/shelters'),
            fetch('/api/status')
        ]);

        if (!sheltersResponse.ok || !statusResponse.ok) {
            throw new Error('APIからデータを取得できませんでした。');
        }

        const shelters = await sheltersResponse.json();
        const statusData = await statusResponse.json();

        // おすすめ避難所の判定にも利用する
        shelterData = shelters;
        shelterStatusData = statusData;

        // Leafletで利用できるGeoJSON形式に変換
        const geojson = {
            type: 'FeatureCollection',

            features: shelters
                .filter(shelter =>
                    shelter.latitude != null &&
                    shelter.longitude != null
                )
                .map(shelter => ({
                    type: 'Feature',

                    geometry: {
                        type: 'Point',
                        coordinates: [
                            shelter.longitude,
                            shelter.latitude
                        ]
                    },

                    properties: {
                        common_id: shelter.common_id,
                        name: shelter.shelter_name,
                        address: shelter.address
                    }
                }))
        };

        // 地図上に避難所を表示
        displayShelters(geojson, statusData);

        loading.classList.add('hidden');

        console.log('避難所データの読み込みが完了しました。');

    } catch (error) {
        console.error('データの読み込みに失敗しました:', error);

        loading.textContent =
            'データの読み込みに失敗しました。サーバーを確認してください。';
    }
}

// 混雑状況を判定する
function getCrowdingInfo(status) {

    // 避難者向けAPIから返された混雑状況
    if (status.crowding_class) {

        const classes = {
            available: {
                className: 'available',
                label: '空きあり',
                rate: null
            },
            crowded: {
                className: 'crowded',
                label: 'やや混雑',
                rate: null
            },
            full: {
                className: 'full',
                label: '満員',
                rate: null
            },
            unknown: {
                className: 'unknown',
                label: '未設定',
                rate: null
            }
        };

        return classes[status.crowding_class] || classes.unknown;
    }

    // 管理者向けの混雑状況判定
    const people = Number(status.current_people) || 0;
    const capacity = Number(status.capacity) || 0;

    if (capacity <= 0) {
        return {
            className: 'unknown',
            label: '収容人数未設定',
            rate: null
        };
    }

    const rate = people / capacity * 100;

    if (rate >= 100) {
        return {
            className: 'full',
            label: '満員',
            rate: Math.round(rate)
        };
    }

    if (rate >= 50) {
        return {
            className: 'crowded',
            label: 'やや混雑',
            rate: Math.round(rate)
        };
    }

    return {
        className: 'available',
        label: '空きあり',
        rate: Math.round(rate)
    };
}

// ========================================
// 混雑状況に応じたマーカーを作成する
// ========================================

function createShelterIcon(status) {
    const crowding = getCrowdingInfo(status);

    return L.divIcon({
        className: 'shelter-div-icon',
        html: `
            <div class="shelter-marker ${crowding.className}">
            </div>
        `,
        iconSize: [20, 20],
        iconAnchor: [10, 10]
    });
}

// ========================================
// 避難所マーカーの表示
// ========================================


function displayShelters(geojson, statusData) {
    const shelterLayer = L.geoJSON(geojson, {
        pointToLayer: function (feature, latlng) {
            const commonId = feature.properties.common_id;

            const status = statusData[commonId] || {
                current_people: 0,
                capacity: 0
            };

            return L.marker(latlng, {
                icon: createShelterIcon(status)
            });
        },

        onEachFeature: function (feature, layer) {

            // 避難者にはポップアップを表示しない
            if (USER_ROLE !== 'admin') {
            return;
            }

            // ここから下は現在の管理者向けポップアップ処理
            const props = feature.properties;
            const commonId = props.common_id;

            // 現在の管理者向けポップアップのコードを残す
        }
    });

    shelterLayer.addTo(map);
}


// ========================================
// 現在地取得機能
// ========================================

function addLocateControl() {

    if (!('geolocation' in navigator)) {
        console.log('このブラウザは位置情報取得に対応していません。');
        return;
    }

    // 現在地ボタンを作成
    const LocateControl = L.Control.extend({

        options: {
            position: 'topleft'
        },

        onAdd: function () {

            const container = L.DomUtil.create(
                'div',
                'leaflet-bar leaflet-control'
            );

            const button = L.DomUtil.create(
                'a',
                '',
                container
            );

            button.innerHTML = '📍';
            button.href = '#';
            button.title = '現在地を表示';

            button.style.fontSize = '18px';
            button.style.textAlign = 'center';
            button.style.textDecoration = 'none';
            button.style.lineHeight = '30px';
            button.style.width = '30px';
            button.style.height = '30px';
            button.style.display = 'block';
            button.style.backgroundColor = 'white';

            // ボタンのクリックイベント
            L.DomEvent.on(button, 'click', function (event) {

                L.DomEvent.preventDefault(event);

                map.locate({
                    setView: true,
                    maxZoom: 16
                });
            });

            return container;
        }
    });

    map.addControl(new LocateControl());


    // 現在地の取得に成功した場合
    map.on('locationfound', function (event) {

        const radius = event.accuracy / 2;

        L.marker(event.latlng)
            .addTo(map)
            .bindPopup(
                `現在地から約${Math.round(radius)}m以内にいます`
            )
            .openPopup();

        L.circle(event.latlng, radius).addTo(map);
    });


    // 現在地の取得に失敗した場合
    map.on('locationerror', function () {

        alert(
            '現在地を取得できませんでした。' +
            'ブラウザの位置情報の権限やGPS設定をご確認ください。'
        );
    });
}


// ========================================
// 混雑状況の凡例の追加
// ========================================

function addCrowdingLegend() {

    const legend = L.control({
        position: 'bottomright'
    });

    legend.onAdd = function () {

        const div = L.DomUtil.create(
            'div',
            'crowding-legend'
        );

        div.innerHTML = `
            <div class="legend-title">
                混雑状況
            </div>

            <div class="legend-item">
                <span class="legend-color legend-available"></span>
                空きあり
            </div>

            <div class="legend-item">
                <span class="legend-color legend-crowded"></span>
                やや混雑
            </div>

            <div class="legend-item">
                <span class="legend-color legend-full"></span>
                満員
            </div>

            <div class="legend-item">
                <span class="legend-color legend-unknown"></span>
                未設定
            </div>
        `;

        L.DomEvent.disableClickPropagation(div);

        return div;
    };

    legend.addTo(map);
}

// ===================================
// 指定避難所の登録・変更機能
// ===================================

// 避難所一覧を取得して選択欄に表示
async function loadShelterOptions() {

    const select = document.getElementById(
        "designated-shelter-select"
    );

    try {
        const response = await fetch("/api/shelter-options");

        if (!response.ok) {
            throw new Error("避難所一覧の取得に失敗しました");
        }

        const shelters = await response.json();

        shelters.forEach(shelter => {

            const option = document.createElement("option");

            option.value = shelter.common_id;
            option.textContent = shelter.shelter_name;

            select.appendChild(option);
        });

    } catch (error) {
        console.error(error);
        showDesignatedShelterMessage(
            "避難所一覧を取得できませんでした。"
        );
    }
}


// 現在の指定避難所を取得
async function loadDesignatedShelter() {

    try {
        const response = await fetch("/api/designated-shelter");

        if (!response.ok) {
            throw new Error("指定避難所の取得に失敗しました");
        }

        const data = await response.json();

        const currentShelter = document.getElementById(
            "current-shelter"
        );

        const select = document.getElementById(
            "designated-shelter-select"
        );

        if (data.designated_shelter_id) {

            currentShelter.textContent =
                data.shelter_name || "避難所情報なし";

            select.value = data.designated_shelter_id;

        } else {

            currentShelter.textContent = "未登録";
        }

    } catch (error) {
        console.error(error);

        document.getElementById(
            "current-shelter"
        ).textContent = "取得できませんでした";
    }
}


// メッセージ表示
function showDesignatedShelterMessage(message) {

    document.getElementById(
        "designated-shelter-message"
    ).textContent = message;
}


// 指定避難所を登録・変更
async function saveDesignatedShelter() {

    const select = document.getElementById(
        "designated-shelter-select"
    );

    const shelterId = select.value;

    if (!shelterId) {
        showDesignatedShelterMessage(
            "避難所を選択してください。"
        );
        return;
    }

    try {
        const response = await fetch("/api/designated-shelter", {
            method: "POST",
            headers: {
                "Content-Type": "application/json"
            },
            body: JSON.stringify({
                common_id: shelterId
            })
        });

        const data = await response.json();

        if (!response.ok) {
            throw new Error(
                data.message || "登録に失敗しました。"
            );
        }

        showDesignatedShelterMessage(data.message);

        // 登録内容を再取得して表示を更新
        await loadDesignatedShelter();

    } catch (error) {
        console.error(error);
        showDesignatedShelterMessage(error.message);
    }
}


// 画面読み込み時に実行
document.addEventListener("DOMContentLoaded", async function () {

    const saveButton = document.getElementById(
        "save-designated-shelter"
    );

    if (!saveButton) {
        return;
    }

    await loadShelterOptions();
    await loadDesignatedShelter();

    saveButton.addEventListener(
        "click",
        saveDesignatedShelter
    );
});

// ========================================
// おすすめ避難所機能
// ========================================

// 2地点間の距離を計算する（メートル）
function calculateDistance(lat1, lng1, lat2, lng2) {

    const R = 6371000;

    const toRad = degree => degree * Math.PI / 180;

    const dLat = toRad(lat2 - lat1);
    const dLng = toRad(lng2 - lng1);

    const a =
        Math.sin(dLat / 2) ** 2 +
        Math.cos(toRad(lat1)) *
        Math.cos(toRad(lat2)) *
        Math.sin(dLng / 2) ** 2;

    const c = 2 * Math.atan2(
        Math.sqrt(a),
        Math.sqrt(1 - a)
    );

    return R * c;
}


// 距離を見やすい形式に変換
function formatDistance(distance) {

    if (distance < 1000) {
        return `${Math.round(distance)}m`;
    }

    return `${(distance / 1000).toFixed(1)}km`;
}


// おすすめ避難所を検索
function findRecommendedShelters(userLat, userLng) {

    const recommendations = shelterData
        .filter(shelter => {

            // 位置情報がない避難所は除外
            if (
                shelter.latitude == null ||
                shelter.longitude == null
            ) {
                return false;
            }

            const status =
                shelterStatusData[shelter.common_id];

            if (!status) {
                return false;
            }

            // 満員・未設定の避難所は除外
            const crowding = getCrowdingInfo(status);

            return (
                crowding.className === 'available' ||
                crowding.className === 'crowded'
            );
        })
        .map(shelter => {

            const distance = calculateDistance(
                userLat,
                userLng,
                Number(shelter.latitude),
                Number(shelter.longitude)
            );

            const crowding = getCrowdingInfo(
                shelterStatusData[shelter.common_id]
            );

            return {
                ...shelter,
                distance: distance,
                crowding: crowding
            };
        });

    // 距離が近い順に並べる
    recommendations.sort(
        (a, b) => a.distance - b.distance
    );

    // 上位3件を返す
    return recommendations.slice(0, 3);
}


// おすすめ避難所を画面に表示
function displayRecommendations(recommendations) {

    const list = document.getElementById(
        'recommend-list'
    );

    const message = document.getElementById(
        'recommend-message'
    );

    list.replaceChildren();

    if (recommendations.length === 0) {

        message.textContent =
            '現在、おすすめできる避難所が見つかりませんでした。';

        return;
    }

    message.textContent =
        `${recommendations.length}件の避難所が見つかりました。`;

    recommendations.forEach((shelter, index) => {

        const card = document.createElement('div');
        card.className = 'recommend-card';

        const title = document.createElement('h3');
        title.textContent =
            `${index + 1}. ${shelter.shelter_name}`;

        const address = document.createElement('p');
        address.textContent =
            `住所：${shelter.address || '住所未登録'}`;

        const distance = document.createElement('p');
        distance.textContent =
            `現在地から：約${formatDistance(shelter.distance)}`;

        const crowding = document.createElement('p');
        crowding.textContent =
            `混雑状況：${shelter.crowding.label}`;

        card.append(
            title,
            address,
            distance,
            crowding
        );

        // クリックすると地図上で避難所の場所を表示
        card.addEventListener('click', () => {

            map.setView(
                [
                    Number(shelter.latitude),
                    Number(shelter.longitude)
                ],
                17
            );
        });

        list.appendChild(card);
    });
}


// おすすめ避難所の検索ボタン
document.addEventListener('DOMContentLoaded', function () {

    const button = document.getElementById(
        'recommend-button'
    );

    if (!button) {
        return;
    }

    button.addEventListener('click', function () {

        const message = document.getElementById(
            'recommend-message'
        );

        if (shelterData.length === 0) {

            message.textContent =
                '避難所データを読み込んでいます。少し待ってから再度お試しください。';

            return;
        }

        if (!navigator.geolocation) {

            message.textContent =
                'このブラウザでは位置情報を利用できません。';

            return;
        }

        message.textContent =
            '現在地を取得しています...';

        navigator.geolocation.getCurrentPosition(

            function (position) {

                const userLat =
                    position.coords.latitude;

                const userLng =
                    position.coords.longitude;

                const recommendations =
                    findRecommendedShelters(
                        userLat,
                        userLng
                    );

                displayRecommendations(
                    recommendations
                );
            },

            function (error) {

                console.error(
                    '位置情報取得エラー:',
                    error
                );

                message.textContent =
                    '現在地を取得できませんでした。ブラウザの位置情報を許可してください。';
            },

            {
                enableHighAccuracy: true,
                timeout: 10000,
                maximumAge: 60000
            }
        );
    });
});

// ========================================
// 初期処理
// ========================================

// 現在地ボタンを追加
addLocateControl();

// 混雑状況の凡例を追加
addCrowdingLegend();

// 避難所データを読み込む
loadShelters();