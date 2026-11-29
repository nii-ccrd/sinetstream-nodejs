# MicroPython Writer と Optimist の受け入れ試験

## 検証結果

| 確認項目 | 結果 |
|---|---|
| 公式 MicroPython Writer → Aedes → Node.js Reader 2台 | Unix 版 MicroPython で実行。3件のトピック、epoch マイクロ秒、ペイロード全バイトが両 Reader で一致した。 |
| 新旧混在と片系停止 | 採取した v3 パケットと旧艇相当の生 SenML JSON を同じ Aedes に流すホスト試験で確認。旧艇相当の購読は継続し、地図相当・DB 相当の各 Reader を個別に閉じても残る Reader が次の v3 パケットを受信した。 |
| ATOM S3R → Wi-Fi → さくらの MQTT ブローカー → Node.js Reader 2本 | QoS 1 で v3 を1件送信。両 Reader でトピック、時刻、ペイロード全バイトが一致した。MQTT 上の v3 パケット全体も Node.js のエンコード結果と一致した。 |
| Optimist の地図表示と TimescaleDB 保存 | PPP 経由の MQTT 通信の問題が解決するまで保留。調査時点の地図・DB は生の MQTT ペイロードを SenML として処理する。v3 の入口と旧艇との振り分けは利用先側で実装する。 |

Optimist の参照コミットは `8c28341434ee44f8d357a55b42f7216b17988d5b`。艇上コードは `obs/v1/{node}/{stream}/senml-json` を使い、地図と DB は MQTT の `message` イベントからそれぞれ `parsePayload` を呼ぶ。Optimist の Aedes ロックは 1.1.1。ホストで使った `acceptance/v3/…` と `acceptance/raw/…` は試験用のトピックで、利用先の移行時に使うトピックは Optimist 側で決める。[艇上コード](https://github.com/nii-ccrd/sinetstream-optimist/blob/8c28341434ee44f8d357a55b42f7216b17988d5b/modules/yacht/main.py#L80) · [地図](https://github.com/nii-ccrd/sinetstream-optimist/blob/8c28341434ee44f8d357a55b42f7216b17988d5b/visualizer/src/realtime/map/server.cjs#L807) · [DB](https://github.com/nii-ccrd/sinetstream-optimist/blob/8c28341434ee44f8d357a55b42f7216b17988d5b/subscriber/src/timescaledb/main.cjs#L329) · [Aedes ロック](https://github.com/nii-ccrd/sinetstream-optimist/blob/8c28341434ee44f8d357a55b42f7216b17988d5b/broker/package-lock.json#L146)

関連する変更は Node.js Reader の PR #14 と MQTT 双方向試験の PR #15。Optimist および端末の改修 PR は利用先側の作業時に Issue #8 へ記録する。[PR #14](https://github.com/nii-ccrd/sinetstream-nodejs/pull/14) · [PR #15](https://github.com/nii-ccrd/sinetstream-nodejs/pull/15) · [Issue #8](https://github.com/nii-ccrd/sinetstream-nodejs/issues/8)

## ATOM S3R の Wi-Fi 実機試験

UiFlow2 V2.4.2 の ATOM S3R で、上流コミット `5e725da9a41cb5d345c9f5636752eae92e5dc153` の公式 MicroPython `MessageWriter` を使った。`sys.implementation` は MicroPython 1.25.0、`_machine='M5STACK AtomS3R with ESP32-S3-PICO-1'`、`_build='M5STACK_AtomS3R'`、`_mpy=11014`。`time.gmtime(0)` は 1970-01-01 を返した。

端末の Wi-Fi からさくらのテスト用 MQTT ブローカーへ送信し、Windows 上の Node.js `MessageReader` 2本と MQTT の直接購読で受信を照合した。Writer には時刻 `1.125` 秒と3バイト `41 00 ff` を渡した。送信側の期待時刻と両 Reader の `timestampUs` は `1125000` で一致した。

```json
{
  "topic": "experiment/ppp/m5stack-wifi-v3",
  "qos": 1,
  "timestampUs": "1125000",
  "epochYear": 1970,
  "payloadHex": "4100ff",
  "wireHex": "df0300000000c3011f9c0c91eb33664f90aa8901064100ff",
  "readers": 2
}
```

## 実パケットの採取と再生

採取スクリプトは未改変の公式 MicroPython `MessageWriter` を起動し、MQTT 3.1.1 の QoS 1 で Aedes のループバックポートに送信する。Aedes が受け取った MQTT ペイロードを `wireHex` に保存し、2つの Node.js `MessageReader` がともに入力と一致した場合に JSON を出力する。入力には NUL・非 UTF-8 を含む3バイトと、架空の座標を含む SenML JSON 2件を用いた。ペイロードの SenML `bt` と v3 のパケット時刻は別のフィールドとして扱う。[採取データ](../test/fixtures/v3-micropython-unix.json)

| 要素 | 採取時の参照版 |
|---|---|
| SINETStream MicroPython 実装 | `5e725da9a41cb5d345c9f5636752eae92e5dc153`（1.10 系ソース） |
| uavro | 上流のサブモジュール `36e5054967a1a55ca99898d4d0f3f394692bd621` |
| MicroPython | `v1.23.0`、コミット `a61c446c0b34e82aeb54b9770250d267656f2b7f`、Unix standard、Linux x86_64、GCC 14.2.0、FFI 無効 |
| micropython-lib | 上流のサブモジュール `50ed36fbeb919753bcc26ce13a8cffd7691d06ef`（標準ライブラリ補助モジュールと `umqtt.simple`） |
| Node.js と Aedes | Node.js 24.22.3、Aedes 1.2.0（このリポジトリのロック） |

採取時の Unix ビルドでは `time.gmtime(0)` が 1970-01-01 を返した。別の作業コピーで Aedes を Optimist と同じ 1.1.1 に切り替えて再実行し、採取 JSON の一致と、新旧混在・各 Reader 停止の再生試験の成功を確認した。

次のコマンドは、このリポジトリのルートから Linux で実行する。Git、GNU Make、C コンパイラー、上流のビルド用の Python 3、Node.js が必要。MicroPython のバージョンと Unix ポートは、公式 MicroPython 実装のテスト用 Dockerfile に合わせている。[公式テスト用 Dockerfile](https://github.com/nii-gakunin-cloud/sinetstream-upython/blob/5e725da9a41cb5d345c9f5636752eae92e5dc153/test/Dockerfile)

```bash
npm ci
work=$(mktemp -d)
git clone --depth=1 --branch v1.23.0 https://github.com/micropython/micropython.git "$work/micropython"
make -C "$work/micropython/ports/unix" MICROPY_PY_FFI=0 submodules
make -j4 -C "$work/micropython/ports/unix" MICROPY_PY_FFI=0

reference="$work/sinetstream-upython"
git init -q "$reference"
git -C "$reference" remote add origin https://github.com/nii-gakunin-cloud/sinetstream-upython.git
git -C "$reference" fetch --depth=1 origin 5e725da9a41cb5d345c9f5636752eae92e5dc153
git -C "$reference" checkout --detach FETCH_HEAD
git -C "$reference" submodule update --init --depth=1

library="$work/micropython/lib/micropython-lib"
export MICROPYPATH=".frozen:$reference/src:$reference/lib/uavro/src:$reference/plugins/broker/mqtt/src"
for module in base64 copy datetime io logging pathlib struct types; do
  MICROPYPATH="$MICROPYPATH:$library/python-stdlib/$module"
done
export MICROPYPATH="$MICROPYPATH:$library/micropython/umqtt.simple"
micropython="$work/micropython/ports/unix/build-standard/micropython"
"$micropython" -c 'import sys, time; print(sys.implementation); print(time.gmtime(0)[:3])'
node scripts/capture-micropython-mqtt.cjs "$micropython" > "$work/capture.json"
cmp "$work/capture.json" test/fixtures/v3-micropython-unix.json
node --test test/micropython-acceptance.test.cjs
```

PR の CI は `npm test` で採取済みパケットの再生を実行する。地図相当と DB 相当にはそれぞれ生データ用と v3 用の `MessageReader` を用意し、固有の Client ID と別フィルターで同時に購読する。v3 の時刻、生データの `timestampUs: null`、両形式の全バイトを確認する。地図または DB 相当の両 Reader を閉じた後は、残る系統で両形式の受信が続くことを確認する。[生ペイロード互換モード](compatibility.md#生ペイロード互換モード)

## Optimist の受け入れ手順

PPP 経由の MQTT 通信を確認できるようになってから、艇の通信経路、地図表示、TimescaleDB への保存、新旧艇の同時運用、片系停止を確認する。

1. **対象を固定する。** 検証用の Aedes、地図、TimescaleDB を使う。利用先側で合意したトピックと購読条件を設定し、新旧それぞれにテスト艇 ID を割り当てる。Optimist・Node.js ライブラリ・MicroPython Writer のコミット、Aedes と Node.js の版、端末機種、UIFlow2 / MicroPython ファームウェア、`sys.implementation`、取得できる場合は `os.uname()`、`time.gmtime(0)` と通信経路を記録する。[Optimist 端末セットアップ](https://github.com/nii-ccrd/sinetstream-optimist/blob/8c28341434ee44f8d357a55b42f7216b17988d5b/docs/install/device.md)
2. **実出力を採取する。** 新艇の MicroPython Writer からテスト座標を送信し、時刻とペイロードの入力、Aedes で採取した MQTT トピックと v3 パケット全体の hex を対応付ける。地図と DB のそれぞれでデコード直後のトピック、epoch マイクロ秒、全バイトを照合する。地図の点と TimescaleDB の保存行も、同じ艇 ID・観測時刻・座標を持つことを確認する。
3. **新旧を同時に動かす。** 旧艇の現行設定による生 SenML と新艇の v3 を交互に送る。両艇が地図と DB に現れ、艇 ID・時刻が混ざらず、形式に応じた経路で受け取れることを確認する。実際に採用する JSON / CBOR の組み合わせを記録する。
4. **片系停止を両方向で確認する。** 地図だけを停止して新旧を送信し、DB 側の受信・保存が続くことを確認する。地図を再開して次の送信を確認し、今度は DB だけを停止して地図の更新が続くことを確認する。再開後は両系で新しいサンプルを照合する。
5. **結果を記録する。** 送信・受信時刻、トピック、入力と採取結果の hex、地図の確認結果、DB クエリと結果、各停止・再開の時刻と合否、利用先側 PR を Issue #8 に追記する。[Issue #8](https://github.com/nii-ccrd/sinetstream-nodejs/issues/8)
