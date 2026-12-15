// ========================================
// 地図の初期設定
// ========================================

// 名古屋市付近を中心に地図を初期化
const map = L.map('map').setView([35.1815, 136.9064], 13);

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

// データにHTMLタグなどが含まれていても、HTMLとして実行されないようにする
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

let shelterGeoJSON=null;
const shelterCircles=L.layerGroup().addTo(map);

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
        console.log('APIから取得した避難所データ:', shelters);
        console.log('最初の避難所:', shelters[0]);
        const statusData = await statusResponse.json();

        // Leafletで利用できるGeoJSON形式に変換
        shelterGeoJSON = {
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

        // GeoJSONの変換結果を確認
        console.log('GeoJSON全体:', shelterGeoJSON);
        console.log('最初のFeature:', shelterGeoJSON.features[0]);
        console.log('最初の避難所のcoordinates:',shelterGeoJSON.features[0]?.geometry?.coordinates);

        // 地図上に避難所を表示
        //displayShelters(geojson, statusData);
        displayShelters(shelterGeoJSON, statusData);

        // 避難所リストから来た場合（?id=）は、その避難所を中心に表示
        focusRequestedShelter(shelters);

        loading.classList.add('hidden');

        console.log('避難所データの読み込みが完了しました。');

    } catch (error) {
        console.error('データの読み込みに失敗しました:', error);

        loading.textContent =
            'データの読み込みに失敗しました。サーバーを確認してください。';
    }
}

// URLの ?id= で指定された避難所を地図の中心にして、名前を表示する
function focusRequestedShelter(shelters) {
    const requestedId = new URLSearchParams(location.search).get('id');

    if (!requestedId) return;

    const shelter = shelters.find(
        item => String(item.common_id) === String(requestedId)
    );

    if (!shelter || shelter.latitude == null || shelter.longitude == null) {
        return;
    }

    const latlng = [shelter.latitude, shelter.longitude];

    map.setView(latlng, 16);

    L.popup({ closeButton: true, offset: [0, -8] })
        .setLatLng(latlng)
        .setContent(escapeHTML(shelter.shelter_name || '名称不明'))
        .openOn(map);
}

// 混雑状況を判定する
function getCrowdingInfo(status) {

    // 避難者向けAPIから返された混雑状況
    if (status.crowding_class) {

        const classes = {
            available: {
                className: 'available',
                label: '余裕あり',
                rate: null
            },
            crowded: {
                className: 'crowded',
                label: 'やや混雑',
                rate: null
            },
            full: {
                className: 'full',
                label: '満員に近い',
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

    if (rate >= 90) {
        return {
            className: 'full',
            label: '満員に近い',
            rate: Math.round(rate)
        };
    }

    if (rate >= 60) {
        return {
            className: 'crowded',
            label: 'やや混雑',
            rate: Math.round(rate)
        };
    }

    return {
        className: 'available',
        label: '余裕あり',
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
// 現在地取得・入退所自動判定機能
// ========================================

function addLocateControl() {

    if (!('geolocation' in navigator)) {
        console.log('このブラウザは位置情報取得に対応していません。');
        return;
    }

    // 判定に使用する設定
    const ENTRY_RADIUS = 100;       // 入所判定の距離（m）
    const EXIT_RADIUS = 150;        // 退所判定の距離（m）
    const ENTRY_TIME = 1 * 60 * 1000; // 入所まで1分
    const EXIT_TIME = 0.5 * 60 * 1000;  // 退所まで2分
    const MAX_ACCURACY = 150;        // GPS誤差の上限（m）

    // GPS取得状態
    let watchId = null;

    // 入所判定用
    let candidateShelterId = null;
    let insideSince = null;

    // 退所判定用
    let activeShelterId = null;
    let outsideSince = null;


    // ------------------------------------
    // 入所状態を復元
    // ------------------------------------
    async function restoreShelterPresence() {

        try {

            const response = await fetch('/api/shelter-presence');

            const data = await response.json();

            if (!response.ok || !data.success) {
                throw new Error(
                    data.message || '入所状態を取得できませんでした。'
                );
            }

            if (data.active) {

                activeShelterId = data.common_id;

                console.log(
                    '入所状態を復元しました:',
                    activeShelterId
                );

            } else {

                activeShelterId = null;

                console.log('現在、入所していません。');

            }

            return true;

        } catch (error) {

            console.error('入所状態の復元エラー:', error);

            return false;
        }
    }


    let lastPositionTime = null;

    let entryRequestInProgress = false;
    let exitRequestInProgress = false;

    // 現在地のマーカー表示用
    const locationLayer = L.layerGroup().addTo(map);

    // ------------------------------------
    // 入退所履歴をFlask APIに送信
    // ------------------------------------
    async function sendPresence(commonId, action) {

        try {

            const response = await fetch('/api/shelter-presence', {

                method: 'POST',

                headers: {
                    'Content-Type': 'application/json'
                },

                body: JSON.stringify({
                    common_id: commonId,
                    action: action
                })

            });

            const data = await response.json();

            if (!response.ok || !data.success) {
                throw new Error(data.message || '入退所の記録に失敗しました。');
            }

            console.log(data.message);

            return true;

        } catch (error) {

            console.error('入退所記録エラー:', error);

            return false;
        }
    }

    // ------------------------------------
    // 現在地ボタンを作成
    // ------------------------------------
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
            button.title = 'GPS監視を開始・停止';

            button.style.fontSize = '18px';
            button.style.textAlign = 'center';
            button.style.textDecoration = 'none';
            button.style.lineHeight = '30px';
            button.style.width = '30px';
            button.style.height = '30px';
            button.style.display = 'block';
            button.style.backgroundColor = 'white';

            L.DomEvent.on(button, 'click', async function (event) {

                L.DomEvent.preventDefault(event);

                // GPS監視中なら停止
                if (watchId !== null) {

                    navigator.geolocation.clearWatch(watchId);

                    watchId = null;
                    candidateShelterId = null;
                    insideSince = null;
                    outsideSince = null;
                    lastPositionTime = null;

                    button.innerHTML = '📍';

                    console.log('GPS監視を停止しました。');

                    return;
                }

                if (!shelterGeoJSON || !shelterGeoJSON.features.length) {
                    alert('避難所データを読み込んでから開始してください。');
                    return;
                }

                // 入所状態を復元
                const restored = await restoreShelterPresence();

                if (!restored) {
                    alert('入所状態を取得できませんでした。');
                    return;
                }

                // GPS監視を開始
                watchId = navigator.geolocation.watchPosition(

                    async function (position) {

                        const lat = position.coords.latitude;
                        const lng = position.coords.longitude;
                        const accuracy = position.coords.accuracy;
                        const now = Date.now();

                        // 前回取得から60秒以上空いた場合、
                        // 継続して滞在したとは判定しない
                        if (
                            lastPositionTime !== null &&
                            now - lastPositionTime > 60000
                        ) {
                            console.log("GPS取得間隔が60秒を超えました:", {
                                elapsed: Math.round((now - lastPositionTime) / 1000)
                            });

                            // 入所判定だけリセットする
                            candidateShelterId = null;
                            insideSince = null;
                        }

                        lastPositionTime = now;

                        // GPS精度が悪い場合は判定しない
                        if (accuracy > MAX_ACCURACY) {
                            console.log('GPS精度が不足しています:', accuracy);
                            return;
                        }

                        const currentLatlng = L.latLng(lat, lng);

                        // 現在地を表示
                        locationLayer.clearLayers();

                        L.marker(currentLatlng)
                            .bindPopup(
                                `現在地：GPS誤差 約${Math.round(accuracy)}m`
                            )
                            .addTo(locationLayer);

                        L.circle(currentLatlng, {
                            radius: accuracy
                        }).addTo(locationLayer);

                        map.setView(currentLatlng, 16);

                        // --------------------------------
                        // 避難所との距離を計算
                        // --------------------------------

                        let nearestShelter = null;
                        let nearestDistance = Infinity;

                        shelterGeoJSON.features.forEach(function (feature) {

                            if (!feature || !feature.geometry) {
                                return;
                            }

                            const coordinates = feature.geometry.coordinates;

                            if (
                                !Array.isArray(coordinates) ||
                                coordinates.length < 2
                            ) {
                                return;
                            }

                            const shelterLatlng = L.latLng(
                                Number(coordinates[1]),
                                Number(coordinates[0])
                            );

                            const distance = currentLatlng.distanceTo(
                                shelterLatlng
                            );

                            if (distance < nearestDistance) {
                                nearestDistance = distance;
                                nearestShelter = feature;
                            }

                        });

                        // --------------------------------
                        // 入所済みの場合：退所判定
                        // --------------------------------

                        if (activeShelterId !== null) {

                            const activeFeature =
                                shelterGeoJSON.features.find(
                                    feature =>
                                        String(feature.properties.common_id) ===
                                        String(activeShelterId)
                                );

                            if (!activeFeature) {
                                return;
                            }

                            const coordinates =
                                activeFeature.geometry.coordinates;

                            const activeLatlng = L.latLng(
                                Number(coordinates[1]),
                                Number(coordinates[0])
                            );

                            const distance = currentLatlng.distanceTo(
                                activeLatlng
                            );

                            console.log("退所判定の距離:", Math.round(distance), "m");

                            if (distance <= EXIT_RADIUS) {
                                console.log("避難所の近くに戻りました");
                                outsideSince = null;
                            } else {

                                if (outsideSince === null) {
                                    outsideSince = now;
                                }

                                const outsideDuration =
                                    now - outsideSince;

                                console.log(
                                    '退所判定まで残り:',
                                    Math.max(
                                        0,
                                        Math.ceil(
                                            (EXIT_TIME - outsideDuration) / 1000
                                        )
                                    ),
                                    '秒'
                                );

                                if (
                                    outsideDuration >= EXIT_TIME &&
                                    !exitRequestInProgress
                                ) {

                                    exitRequestInProgress = true;

                                    const success = await sendPresence(
                                        activeShelterId,
                                        'exit'
                                    );

                                    if (success) {
                                        activeShelterId = null;
                                        outsideSince = null;

                                        console.log('退所を記録しました。');
                                    }

                                    exitRequestInProgress = false;
                                }
                            }

                            return;
                        }

                        // --------------------------------
                        // 未入所の場合：入所判定
                        // --------------------------------

                        if (
                            !nearestShelter ||
                            nearestDistance > ENTRY_RADIUS
                        ) {
                            console.log("入所判定リセット：避難所から離れています", {
                                nearestDistance: Math.round(nearestDistance),
                                entryRadius: ENTRY_RADIUS,
                                accuracy: Math.round(accuracy),
                                nearestShelter: nearestShelter?.properties?.name
                            });

                            candidateShelterId = null;
                            insideSince = null;
                            return;
                        }

                        const commonId =
                            nearestShelter.properties.common_id;

                        // 判定対象の避難所が変わった場合
                        if (
                            String(candidateShelterId) !== String(commonId)
                        ) {
                            console.log("入所判定対象が変更されました", {
                                previous: candidateShelterId,
                                current: commonId
                            });

                            candidateShelterId = commonId;
                            insideSince = now;

                            console.log(
                                '入所判定を開始:',
                                nearestShelter.properties.name
                            );
                        }

                        const insideDuration = now - insideSince;

                        console.log(
                            '入所判定まで残り:',
                            Math.max(
                                0,
                                Math.ceil(
                                    (ENTRY_TIME - insideDuration) / 1000
                                )
                            ),
                            '秒'
                        );

                        // 5分間滞在したら入所を記録
                        if (
                            insideDuration >= ENTRY_TIME &&
                            !entryRequestInProgress
                        ) {

                            entryRequestInProgress = true;

                            const success = await sendPresence(
                                commonId,
                                'enter'
                            );

                            if (success) {

                                activeShelterId = commonId;

                                candidateShelterId = null;
                                insideSince = null;

                                console.log('入所を記録しました。');
                            }

                            entryRequestInProgress = false;
                        }

                    },

                    function (error) {

                        console.error('GPS取得エラー:', error);

                    },

                    {
                        enableHighAccuracy: true,
                        maximumAge: 10000,
                        timeout: 20000
                    }

                );

                button.innerHTML = '⏹';

                console.log('GPS監視を開始しました。');

            });

            return container;
        }

    });

    map.addControl(new LocateControl());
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
                余裕あり
            </div>

            <div class="legend-item">
                <span class="legend-color legend-crowded"></span>
                やや混雑
            </div>

            <div class="legend-item">
                <span class="legend-color legend-full"></span>
                満員に近い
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

// 距離を見やすい形式に変換
function formatDistance(distance) {

    if (distance < 1000) {
        return `${Math.round(distance)}m`;
    }

    return `${(distance / 1000).toFixed(1)}km`;
}


// 避難所カードを作成
function createRecommendationCard(shelter, index, isDesignated = false) {

    const card = document.createElement('div');
    card.className = 'recommend-card';

    const title = document.createElement('h3');

    if (isDesignated) {
        title.textContent = `指定避難所：${shelter.shelter_name}`;
    } else {
        title.textContent = `${index + 1}. ${shelter.shelter_name}`;
    }

    const address = document.createElement('p');
    address.textContent =
        `住所：${shelter.address || '住所未登録'}`;

    const distance = document.createElement('p');
    distance.textContent =
        `現在地から：約${formatDistance(shelter.distance_m)}`;

    const crowdingLabels = {
        available: '空きあり',
        crowded: 'やや混雑',
        full: '満員',
        unknown: '未設定'
    };

    const crowding = document.createElement('p');
    crowding.textContent =
        `混雑状況：${crowdingLabels[shelter.crowding_class] || '未設定'}`;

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

    return card;
}


// おすすめ避難所を画面に表示
function displayRecommendations(data) {

    const list = document.getElementById('recommend-list');
    const message = document.getElementById('recommend-message');

    list.replaceChildren();

    const designated = data.designated_shelter;
    const recommendations = data.recommendations || [];

    // 案内方法に応じて表示内容を変更
    if (data.guidance === 'designated') {

        message.textContent =
            '指定避難所が近くにあります。指定避難所への避難を案内します。';

        list.appendChild(
            createRecommendationCard(designated, 0, true)
        );

        return;
    }

    if (data.guidance === 'both') {

        message.textContent =
            '指定避難所と、周辺のおすすめ避難所を表示しています。';

        list.appendChild(
            createRecommendationCard(designated, 0, true)
        );

    } else if (data.guidance === 'nearby') {

        message.textContent =
            '指定避難所が遠いため、現在地からおすすめの避難所を表示しています。';

    }

    // おすすめ避難所がない場合
    if (recommendations.length === 0) {

        const noResult = document.createElement('p');

        noResult.textContent =
            '現在、おすすめできる避難所が見つかりませんでした。';

        list.appendChild(noResult);

        return;
    }

    // おすすめ避難所を表示
    recommendations.forEach((shelter, index) => {

        list.appendChild(
            createRecommendationCard(shelter, index)
        );

    });
}

// おすすめ避難所の検索ボタン
document.addEventListener('DOMContentLoaded', function () {

    const button = document.getElementById('recommend-button');

    if (!button) {
        return;
    }

    button.addEventListener('click', function () {

        const message = document.getElementById('recommend-message');

        if (!navigator.geolocation) {

            message.textContent =
                'このブラウザでは位置情報を利用できません。';

            return;
        }

        message.textContent = '現在地を取得しています...';

        button.disabled = true;

        navigator.geolocation.getCurrentPosition(

            async function (position) {

                const userLat = position.coords.latitude;
                const userLng = position.coords.longitude;

                message.textContent =
                    'おすすめの避難所を検索しています...';

                try {

                    // Flask APIに現在地を送信
                    const response = await fetch('/api/recommend-shelters', {

                        method: 'POST',

                        headers: {
                            'Content-Type': 'application/json'
                        },

                        body: JSON.stringify({
                            latitude: userLat,
                            longitude: userLng
                        })

                    });

                    const data = await response.json();

                    if (!response.ok || !data.success) {
                        throw new Error(
                            data.message || 'おすすめ避難所を取得できませんでした。'
                        );
                    }

                    // 結果を画面に表示
                    displayRecommendations(data);

                } catch (error) {

                    console.error('おすすめ避難所取得エラー:', error);

                    message.textContent = error.message;

                } finally {

                    button.disabled = false;

                }

            },

            function (error) {

                console.error('位置情報取得エラー:', error);

                message.textContent =
                    '現在地を取得できませんでした。ブラウザの位置情報を許可してください。';

                button.disabled = false;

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