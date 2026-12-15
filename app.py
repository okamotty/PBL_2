from flask import (
    Flask,
    render_template,
    request,
    jsonify,
    session,
    redirect,
    url_for,
    flash,
    g
)
import os
import math

from logisitics import calculate_supply_priority
from supabase import create_client, Client
from dotenv import load_dotenv
from functools import wraps
from flask import g, redirect, url_for, jsonify
from datetime import datetime, timezone

# .envファイルの読み込み
load_dotenv()

# Flaskアプリケーションの初期化
app = Flask(__name__)

# セッションの暗号化キーを環境変数から取得
app.secret_key = os.environ.get("FLASK_SECRET_KEY")

# 秘密鍵の読み込み状態を確認
print("秘密鍵の読み込み:", bool(app.secret_key))

# 秘密鍵が読み込めているか確認
if not app.secret_key:
    raise RuntimeError(
        "FLASK_SECRET_KEYが設定されていません。.envを確認してください。"
    )

# セッションのセキュリティ設定
app.config["SESSION_COOKIE_HTTPONLY"] = True
app.config["SESSION_COOKIE_SAMESITE"] = "Lax"

# SupabaseのURLとキーを環境変数から取得
url = os.environ.get("SUPABASE_URL")
key = os.environ.get("SUPABASE_KEY")
anon_key = os.environ.get("SUPABASE_ANON_KEY")

# 既存のデータベース操作用クライアント
supabase: Client = create_client(url, key)

# ログイン・ユーザー登録用クライアント
auth_supabase: Client = create_client(url, anon_key)

def get_current_user():
    if "access_token" not in session:
        return None

    try:
        # Supabaseにアクセストークンを確認してもらう
        response = auth_supabase.auth.get_user(
            session["access_token"]
        )

        user = response.user

        if not user:
            return None

        # ユーザーの権限を取得
        profile = (
            supabase.table("user_profiles")
            .select("user_id, role, designated_shelter_id")
            .eq("user_id", user.id)
            .single()
            .execute()
        )

        return {
            "user_id": user.id,
            "email": user.email,
            "role": profile.data["role"],
            "designated_shelter_id": profile.data[
                "designated_shelter_id"
            ]
        }

    except Exception as error:
        print("認証確認エラー:", error)
        session.clear()
        return None

def login_required(function):
    @wraps(function)
    def wrapper(*args, **kwargs):
        current_user = get_current_user()

        if current_user is None:
            # 未ログインの場合は、利用する立場の選択画面へ
            return redirect(url_for("welcome"))

        g.current_user = current_user
        return function(*args, **kwargs)

    return wrapper


def admin_required(function):
    @wraps(function)
    def wrapper(*args, **kwargs):
        current_user = get_current_user()

        if current_user is None:
            return jsonify({
                "success": False,
                "message": "ログインが必要です。"
            }), 401

        if current_user["role"] != "admin":
            return jsonify({
                "success": False,
                "message": "管理者権限が必要です。"
            }), 403

        g.current_user = current_user
        return function(*args, **kwargs)

    return wrapper

@app.route('/')
@login_required
def index():
    # 管理者は管理画面へ移動
    if g.current_user["role"] == "admin":
        return redirect(url_for("manage"))

    # 指定避難所が未登録の避難者は、先に登録画面へ
    if (
        g.current_user["role"] == "evacuee"
        and not g.current_user.get("designated_shelter_id")
    ):
        return redirect(url_for("register_shelter"))

    # 避難者は地図画面へ移動
    return render_template(
        "index.html",
        user_role=g.current_user["role"]
    )

# 利用する立場（避難者／行政・スタッフ）の選択画面
@app.route("/welcome")
def welcome():

    # ログイン済みなら、それぞれの画面へ
    if "access_token" in session:
        return redirect(url_for("index"))

    return render_template("welcome.html")


@app.route("/login", methods=["GET", "POST"])
def login():

    # ?for=staff のときは行政・スタッフ用の見た目で表示する
    is_staff = request.args.get("for") == "staff"

    if request.method == "POST":
        email = request.form.get("email")
        password = request.form.get("password")

        try:
            response = auth_supabase.auth.sign_in_with_password({
                "email": email,
                "password": password
            })

            session.clear()
            session["access_token"] = response.session.access_token

            return redirect(url_for("index"))

        except Exception as error:
            print("ログインエラー:", error)
            flash("メールアドレスまたはパスワードが正しくありません。")

    return render_template("login.html", is_staff=is_staff)


@app.route("/register", methods=["GET", "POST"])
def register():

    if request.method == "POST":
        nickname = (request.form.get("nickname") or "").strip()
        email = request.form.get("email")
        password = request.form.get("password") or ""
        password_confirm = request.form.get("password_confirm") or ""

        # 入力内容の確認
        if len(password) < 6:
            flash("パスワードは6文字以上で入力してください。")
            return render_template("register.html", form=request.form)

        if password != password_confirm:
            flash("パスワード（確認）が一致しません。")
            return render_template("register.html", form=request.form)

        if request.form.get("agree") != "on":
            flash("利用規約およびプライバシーポリシーへの同意が必要です。")
            return render_template("register.html", form=request.form)

        try:
            sign_up_data = {
                "email": email,
                "password": password
            }

            # ニックネームはSupabaseのユーザー情報（メタデータ）に保存
            if nickname:
                sign_up_data["options"] = {
                    "data": {"nickname": nickname[:30]}
                }

            response = auth_supabase.auth.sign_up(sign_up_data)

            # メール確認が無効なら登録直後にログインし、
            # 指定避難所の登録へ進む
            if response.session:
                session.clear()
                session["access_token"] = (
                    response.session.access_token
                )

                return redirect(url_for("register_shelter"))

            flash(
                "登録しました。メール確認が必要な場合は、"
                "メールを確認してからログインしてください。"
            )
            return redirect(url_for("login"))

        except Exception as error:
            print("登録エラー:", error)
            flash("アカウントを作成できませんでした。")
            return render_template("register.html", form=request.form)

    return render_template("register.html", form={})


# 避難者の指定避難所登録画面（新規登録の次の画面）
@app.route("/register/shelter")
@login_required
def register_shelter():

    # 指定避難所の登録は避難者のみ
    if g.current_user["role"] != "evacuee":
        return redirect(url_for("index"))

    return render_template("register_shelter.html")


# 避難者：避難所リスト画面
@app.route("/shelters")
@login_required
def shelter_list():

    # 管理者は管理画面の一覧を使う
    if g.current_user["role"] != "evacuee":
        return redirect(url_for("manage"))

    # 指定避難所が未登録なら、先に登録画面へ
    if not g.current_user.get("designated_shelter_id"):
        return redirect(url_for("register_shelter"))

    return render_template("shelter_list.html")


@app.route("/logout")
def logout():
    session.clear()
    return redirect(url_for("welcome"))

# 避難所管理画面
@app.route('/manage')
@login_required
def manage():

    # 避難者は管理画面を利用できない
    if g.current_user["role"] != "admin":
        return redirect(url_for("index"))

    return render_template("manage.html")

# 全避難所の避難状況（地図）画面
@app.route('/manage/map')
@login_required
def manage_map():

    # 避難者は管理用の地図画面を利用できない
    if g.current_user["role"] != "admin":
        return redirect(url_for("index"))

    return render_template("overview.html")

# 物資更新画面
@app.route('/manage/supplies')
@login_required
def manage_supplies():

    # 避難者は物資更新画面を利用できない
    if g.current_user["role"] != "admin":
        return redirect(url_for("index"))

    return render_template("supplies.html")

# Supabaseから避難所の基本情報を取得するAPI
@app.route('/api/shelters', methods=['GET'])
@login_required
def get_shelters():

    all_shelters = []
    batch_size = 500
    start = 0

    while True:
        response = (
            supabase.table('shelters')
            .select('*')
            .range(start, start + batch_size - 1)
            .execute()
        )

        all_shelters.extend(response.data)

        # 取得件数が500件未満なら終了
        if len(response.data) < batch_size:
            break

        start += batch_size

    return jsonify(all_shelters)

# 各避難所のリアルタイムステータスを取得するAPI

@app.route('/api/status', methods=['GET'])
@login_required
def get_status():

    all_status = []
    batch_size = 500
    start = 0

    while True:
        response = (
            supabase.table('shelter_status')
            .select('*')
            .range(start, start + batch_size - 1)
            .execute()
        )

        all_status.extend(response.data)

        if len(response.data) < batch_size:
            break

        start += batch_size

    status_map = {}

    for item in all_status:
        common_id = item["common_id"]

        people = int(item.get("current_people") or 0)
        capacity = int(item.get("capacity") or 0)

        # 管理者にはすべての情報と配送関連の計算結果を返す
        if g.current_user["role"] == "admin":

            # logisitics.py の計算関数を実行
            logistics_result = calculate_supply_priority(item)

            # 計算結果をステータス情報に追加
            if logistics_result is not None:
                item["supply_score"] = logistics_result["supply_score"]
                item["priority"] = logistics_result["priority"]
            else:
                # 避難者が0人の場合
                item["supply_score"] = None
                item["priority"] = None

            status_map[common_id] = item
            continue

        # 避難者には混雑状況だけを返す
        if capacity <= 0:
            crowding_class = "unknown"
        else:
            rate = people / capacity * 100

            if rate >= 90:
                crowding_class = "full"
            elif rate >= 60:
                crowding_class = "crowded"
            else:
                crowding_class = "available"

        status_map[common_id] = {
            "crowding_class": crowding_class
        }

    return jsonify(status_map)

# 避難所一覧を取得するAPI
@app.route('/api/shelter-options', methods=['GET'])
@login_required
def get_shelter_options():

    all_shelters = []
    batch_size = 500
    start = 0

    try:
        while True:
            response = (
                supabase.table('shelters')
                .select('common_id, shelter_name, address')
                .range(start, start + batch_size - 1)
                .execute()
            )

            all_shelters.extend(response.data)

            if len(response.data) < batch_size:
                break

            start += batch_size

        return jsonify(all_shelters)

    except Exception as error:
        print("避難所一覧取得エラー:", error)

        return jsonify({
            "success": False,
            "message": "避難所一覧を取得できませんでした。"
        }), 500

# 避難者のマイ指定避難所を取得するAPI
@app.route('/api/designated-shelter', methods=['GET'])
@login_required
def get_designated_shelter():

    if g.current_user["role"] != "evacuee":
        return jsonify({
            "success": False,
            "message": "避難者のみ利用できます。"
        }), 403

    try:
        response = (
            supabase.table('user_profiles')
            .select('designated_shelter_id')
            .eq('user_id', g.current_user["user_id"])
            .single()
            .execute()
        )

        shelter_id = response.data["designated_shelter_id"]

        shelter_name = None

        if shelter_id:
            shelter_response = (
                supabase.table('shelters')
                .select('shelter_name')
                .eq('common_id', shelter_id)
                .limit(1)
                .execute()
            )

            if shelter_response.data:
                shelter_name = shelter_response.data[0]["shelter_name"]

        return jsonify({
            "designated_shelter_id": shelter_id,
            "shelter_name": shelter_name
        })

    except Exception as error:
        print("指定避難所取得エラー:", error)

        return jsonify({
            "success": False,
            "message": "指定避難所を取得できませんでした。"
        }), 500

# 避難者のマイ指定避難所を更新するAPI
@app.route('/api/designated-shelter', methods=['POST'])
@login_required
def update_designated_shelter():

    if g.current_user["role"] != "evacuee":
        return jsonify({
            "success": False,
            "message": "避難者のみ利用できます。"
        }), 403

    try:
        data = request.get_json(silent=True) or {}
        shelter_id = data.get("common_id")

        if not shelter_id:
            return jsonify({
                "success": False,
                "message": "避難所を選択してください。"
            }), 400

        # 選択された避難所が存在するか確認
        shelter_response = (
            supabase.table('shelters')
            .select('common_id')
            .eq('common_id', shelter_id)
            .limit(1)
            .execute()
        )

        if not shelter_response.data:
            return jsonify({
                "success": False,
                "message": "指定された避難所が存在しません。"
            }), 404

        # 指定避難所を保存
        supabase.table('user_profiles').update({
            "designated_shelter_id": shelter_id
        }).eq(
            "user_id", g.current_user["user_id"]
        ).execute()

        return jsonify({
            "success": True,
            "message": "指定避難所を登録しました。"
        })

    except Exception as error:
        print("指定避難所登録エラー:", error)

        return jsonify({
            "success": False,
            "message": "指定避難所の登録に失敗しました。"
        }), 500


# ========================================
# おすすめ避難所の判定
# ========================================

def calculate_distance(lat1, lng1, lat2, lng2):
    """2地点間の直線距離をメートルで計算する"""
    earth_radius = 6371000

    lat1 = math.radians(lat1)
    lat2 = math.radians(lat2)
    dlat = lat2 - lat1
    dlng = math.radians(lng2 - lng1)

    a = (
        math.sin(dlat / 2) ** 2
        + math.cos(lat1) * math.cos(lat2)
        * math.sin(dlng / 2) ** 2
    )

    return earth_radius * 2 * math.atan2(
        math.sqrt(a), math.sqrt(1 - a)
    )


@app.route('/api/recommend-shelters', methods=['POST'])
@login_required
def recommend_shelters():

    # 避難者のみ利用可能
    if g.current_user["role"] != "evacuee":
        return jsonify({
            "success": False,
            "message": "避難者のみ利用できます。"
        }), 403

    try:
        # 現在地を取得
        data = request.get_json(silent=True) or {}

        try:
            user_lat = float(data.get("latitude"))
            user_lng = float(data.get("longitude"))
        except (TypeError, ValueError):
            return jsonify({
                "success": False,
                "message": "現在地の情報が正しくありません。"
            }), 400

        if not (-90 <= user_lat <= 90 and -180 <= user_lng <= 180):
            return jsonify({
                "success": False,
                "message": "現在地の情報が正しくありません。"
            }), 400

        # 指定避難所を取得
        designated_id = g.current_user["designated_shelter_id"]

        if not designated_id:
            return jsonify({
                "success": False,
                "message": "先に指定避難所を登録してください。"
            }), 400

        designated_response = (
            supabase.table("shelters")
            .select("common_id, shelter_name, address, latitude, longitude")
            .eq("common_id", designated_id)
            .limit(1)
            .execute()
        )

        if not designated_response.data:
            return jsonify({
                "success": False,
                "message": "指定避難所が見つかりません。"
            }), 404

        designated = designated_response.data[0]

        # 指定避難所までの距離
        designated_distance = calculate_distance(
            user_lat,
            user_lng,
            float(designated["latitude"]),
            float(designated["longitude"])
        )

        # 避難所情報をすべて取得
        shelters = []
        start = 0
        batch_size = 500

        while True:
            response = (
                supabase.table("shelters")
                .select("common_id, shelter_name, address, latitude, longitude")
                .range(start, start + batch_size - 1)
                .execute()
            )

            shelters.extend(response.data)

            if len(response.data) < batch_size:
                break

            start += batch_size

        # 人数・収容人数を取得
        statuses = []
        start = 0

        while True:
            response = (
                supabase.table("shelter_status")
                .select("common_id, current_people, capacity")
                .range(start, start + batch_size - 1)
                .execute()
            )

            statuses.extend(response.data)

            if len(response.data) < batch_size:
                break

            start += batch_size

        status_map = {
            item["common_id"]: item
            for item in statuses
        }

        # おすすめ候補を作成
        candidates = []

        designated_status = status_map.get(designated_id)

        if designated_status:
            designated_people = int(
                designated_status.get("current_people") or 0
            )
            designated_capacity = int(
                designated_status.get("capacity") or 0
            )

            if designated_capacity <= 0:
                designated_crowding = "unknown"
            elif designated_people / designated_capacity >= 0.9:
                designated_crowding = "full"
            elif designated_people / designated_capacity >= 0.6:
                designated_crowding = "crowded"
            else:
                designated_crowding = "available"
        else:
            designated_crowding = "unknown"

        for shelter in shelters:

            # 指定避難所は別枠で扱う
            if shelter["common_id"] == designated_id:
                continue

            status = status_map.get(shelter["common_id"])

            # ステータス未登録は候補から除外
            if not status:
                continue

            people = int(status.get("current_people") or 0)
            capacity = int(status.get("capacity") or 0)

            # 収容人数が不明な避難所は除外
            if capacity <= 0:
                continue

            # 混雑率90%以上の避難所はおすすめ候補から除外
            if people / capacity >= 0.9:
                continue

            # 座標がない避難所は除外
            if shelter.get("latitude") is None or shelter.get("longitude") is None:
                continue

            remaining = capacity - people
            crowding_rate = people / capacity

            distance = calculate_distance(
                user_lat,
                user_lng,
                float(shelter["latitude"]),
                float(shelter["longitude"])
            )

            if crowding_rate >= 0.9:
                crowding_class = "full"
            elif crowding_rate >= 0.6:
                crowding_class = "crowded"
            else:
                crowding_class = "available"

            candidates.append({
                "common_id": shelter["common_id"],
                "shelter_name": shelter["shelter_name"],
                "address": shelter.get("address"),
                "latitude": float(shelter["latitude"]),
                "longitude": float(shelter["longitude"]),
                "distance": distance,
                "remaining": remaining,
                "crowding_rate": crowding_rate,
                "crowding_class": crowding_class
            })

        # ========================================
        # スコア計算
        # ========================================

        max_distance = max(
            (item["distance"] for item in candidates),
            default=0
        )

        max_remaining = max(
            (item["remaining"] for item in candidates),
            default=0
        )

        for item in candidates:

            # 距離の正規化
            distance_score = (
                item["distance"] / max_distance
                if max_distance > 0 else 0
            )

            # 収容余裕度の正規化
            capacity_score = (
                item["remaining"] / max_remaining
                if max_remaining > 0 else 0
            )

            # 混雑率
            crowding_rate = item["crowding_rate"]

            # 総合スコア
            score = (
                0.5 * (1 - distance_score)
                + 0.3 * capacity_score
                + 0.2 * (1 - crowding_rate)
            )

            item["score"] = round(score, 4)
            item["distance_m"] = round(item["distance"])

        
        # スコアが高い順に並べる
        candidates.sort(
            key=lambda x: x["score"],
            reverse=True
        )

        # 現在地から1km以内の避難所
        nearby_candidates = [
            shelter
            for shelter in candidates
            if shelter["distance_m"] <= 1000
        ]

        # 現在地から1kmより遠い避難所
        far_candidates = [
            shelter
            for shelter in candidates
            if shelter["distance_m"] > 1000
        ]

        # 1km以内の避難所を優先し、足りない分を遠方から補う
        selected_candidates = (
            nearby_candidates + far_candidates
        )[:3]

        # おすすめ避難所の情報を作成
        recommendations = []

        for item in selected_candidates:
            recommendations.append({
                "common_id": item["common_id"],
                "shelter_name": item["shelter_name"],
                "address": item["address"],
                "latitude": item["latitude"],
                "longitude": item["longitude"],
                "distance_m": item["distance_m"],
                "crowding_class": item["crowding_class"],
                "score": item["score"]
            })


        # ========================================
        # 指定避難所までの距離による案内方法
        # ========================================

        if designated_distance < 500:
            guidance = "designated"

        elif designated_distance < 1000:
            guidance = "both"

        else:
            guidance = "nearby"

        # 指定避難所が満員・混雑状況不明なら
        # 500m以内でも別の避難所を案内する
        if designated_crowding in ("full", "unknown"):
            guidance = "both"

        return jsonify({
            "success": True,
            "guidance": guidance,
            "designated_shelter": {
                "common_id": designated["common_id"],
                "shelter_name": designated["shelter_name"],
                "address": designated.get("address"),
                "latitude": float(designated["latitude"]),
                "longitude": float(designated["longitude"]),
                "distance_m": round(designated_distance),
                "crowding_class": designated_crowding
            },
            "recommendations": recommendations
        })

    except Exception as error:
        print("おすすめ避難所取得エラー:", error)

        return jsonify({
            "success": False,
            "message": "おすすめ避難所の取得に失敗しました。"
        }), 500

# 避難所の人数や物資を更新するAPI
@app.route('/api/status/update', methods=['POST'])
@admin_required
def update_status():
    data = request.get_json()

    if not data or not data.get('common_id'):
        return jsonify({
            "success": False,
            "message": "避難所IDが指定されていません。"
        }), 400

    # 送信された項目だけを更新する
    allowed_fields = [
        "current_people",
        "capacity",
        "supplies_water",
        "supplies_food",
        "supplies_blanket"
    ]

    update_data = {
        field: data[field]
        for field in allowed_fields
        if field in data
    }

    try:
        response = supabase.table('shelter_status').upsert(
            {
                "common_id": data['common_id'],
                **update_data
            },
            on_conflict="common_id"
        ).execute()

        return jsonify({
            "success": True,
            "data": response.data
        })

    except Exception as error:
        print("更新エラー:", error)

        return jsonify({
            "success": False,
            "message": "データの更新に失敗しました。"
        }), 500


# ========================================
# 避難者の現在の入所状態を取得するAPI
# ========================================

@app.route('/api/shelter-presence', methods=['GET'])
@login_required
def get_shelter_presence():

    # 避難者のみ利用可能
    if g.current_user["role"] != "evacuee":
        return jsonify({
            "success": False,
            "message": "避難者のみ利用できます。"
        }), 403

    try:
        evacuee_id = g.current_user["user_id"]

        # このユーザーの最新の入退所履歴を取得
        response = (
            supabase.table("shelter_history")
            .select("common_id, action, recorded_at")
            .eq("evacuee_id", evacuee_id)
            .order("recorded_at", desc=True)
            .limit(1)
            .execute()
        )

        latest_history = (
            response.data[0]
            if response.data else None
        )

        # 最新履歴がenterなら入所中
        if (
            latest_history
            and latest_history["action"] == "enter"
        ):
            return jsonify({
                "success": True,
                "active": True,
                "common_id": latest_history["common_id"]
            })

        # 入所していない場合
        return jsonify({
            "success": True,
            "active": False,
            "common_id": None
        })

    except Exception as error:
        print("入所状態取得エラー:", error)

        return jsonify({
            "success": False,
            "message": "入所状態の取得に失敗しました。"
        }), 500


# ========================================
# 避難者の入退所履歴を保存するAPI
# ========================================

@app.route('/api/shelter-presence', methods=['POST'])
@login_required
def update_shelter_presence():

    # 避難者のみ利用可能
    if g.current_user["role"] != "evacuee":
        return jsonify({
            "success": False,
            "message": "避難者のみ利用できます。"
        }), 403

    try:
        data = request.get_json(silent=True) or {}

        # 送信された情報を取得
        common_id = data.get("common_id")
        action = data.get("action")

        # 入力内容を確認
        if not common_id or action not in ("enter", "exit"):
            return jsonify({
                "success": False,
                "message": "避難所IDまたは入退所情報が正しくありません。"
            }), 400

        # ログイン中のユーザーIDを取得
        evacuee_id = g.current_user["user_id"]

        # 避難所が存在するか確認
        shelter_response = (
            supabase.table("shelters")
            .select("common_id")
            .eq("common_id", common_id)
            .limit(1)
            .execute()
        )

        if not shelter_response.data:
            return jsonify({
                "success": False,
                "message": "指定された避難所が見つかりません。"
            }), 404

        # evacueesにユーザーIDを登録
        # すでに登録されている場合は重複登録しない
        supabase.table("evacuees").upsert(
            {"evacuee_id": evacuee_id},
            on_conflict="evacuee_id",
            ignore_duplicates=True
        ).execute()

        # このユーザーの最新の入退所履歴を取得
        history_response = (
            supabase.table("shelter_history")
            .select("common_id, action, recorded_at")
            .eq("evacuee_id", evacuee_id)
            .order("recorded_at", desc=True)
            .limit(1)
            .execute()
        )

        latest_history = (
            history_response.data[0]
            if history_response.data else None
        )

        # 入所の場合
        if action == "enter":

            # すでに入所中の場合は重複登録しない
            if latest_history and latest_history["action"] == "enter":
                return jsonify({
                    "success": False,
                    "message": "すでに入所中です。"
                }), 409

        # 退所の場合
        else:

            # 入所履歴がない、または別の避難所の場合は拒否
            if (
                not latest_history
                or latest_history["action"] != "enter"
                or latest_history["common_id"] != common_id
            ):
                return jsonify({
                    "success": False,
                    "message": "退所できる状態ではありません。"
                }), 409

        # 入退所履歴を保存
        supabase.table("shelter_history").insert({
            "evacuee_id": evacuee_id,
            "common_id": common_id,
            "action": action,
            "recorded_at": datetime.now(timezone.utc).isoformat()
        }).execute()

        return jsonify({
            "success": True,
            "message": (
                "入所を記録しました。"
                if action == "enter"
                else "退所を記録しました。"
            )
        })

    except Exception as error:
        print("入退所履歴保存エラー:", error)

        return jsonify({
            "success": False,
            "message": "入退所履歴の保存に失敗しました。"
        }), 500


if __name__ == '__main__':
    app.run(debug=True, port=5000)