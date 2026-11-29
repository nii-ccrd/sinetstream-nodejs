# v3 互換仕様と試験

## 参照版

- [Python 参照版](https://github.com/nii-gakunin-cloud/sinetstream/tree/11649b25224a5c520780762936f2cff496a57ec9/python/src/sinetstream) の packet.py、marshal.py、api.py。バージョン間の差異は[公式の互換性ガイド](https://www.sinetstream.net/docs/userguide/compat.html)を参照する。
- [MicroPython 参照版](https://github.com/nii-gakunin-cloud/sinetstream-upython/tree/5e725da9a41cb5d345c9f5636752eae92e5dc153/src/sinetstream) の同名ファイル。更新する際は生成済みデータの差分を確認する。

## 初版のワイヤ形式

圧縮なし、ペイロード暗号化なしの v3 を対象とする。外側は4バイトのマーカー DF 03 00 00 と2バイトのビッグエンディアン鍵バージョン 00 00。続いて Avro single-object マーカー C3 01、固定スキーマ指紋の8バイト 1F 9C 0C 91 EB 33 66 4F、その後に Avro long の tstamp と Avro bytes の msg を順に格納する。tstamp は epoch マイクロ秒で、Avro の long のバイナリ符号化を使う。msg の内容はアプリケーションが決める。圧縮の有無は送受信側で合わせる。

## コーデック API とエラー

`encode(payload, timestampUs)` は `Buffer` と符号付き64ビット範囲の `bigint` を受け取り、v3 パケットを `Buffer` で返す。`decode(wire)` はパケットの `Buffer` を受け取り、`{ payload, timestampUs }` を返す。返す `Buffer` は入力から独立している。

受信パケットを処理できない場合、`decode` は `V3DecodeError` を投げる。`code` で次のように区別する。

| `code` | 条件 |
|---|---|
| `ERR_SINETSTREAM_INVALID_MESSAGE` | 切り詰め、マーカーや指紋の不一致、64ビットを超える Avro long、負のペイロード長、宣言長と残りバイト数の不一致（余分な末尾バイトを含む） |
| `ERR_SINETSTREAM_UNSUPPORTED_FORMAT` | v3 の外側ヘッダーがなく Avro マーカーから始まる形式、認識できるマーカーでバージョンが v3 以外、非ゼロの鍵バージョン |

引数の型が異なる場合は `TypeError`、エンコードする時刻が符号付き64ビット範囲を外れる場合は `RangeError` を投げる。

## MQTT Writer

`new MessageWriter({ brokerUrl, topic, clientId, username, password, tls, qos, timeoutMs, userDataOnly })` は外部ブローカーに MQTT 3.1.1 で接続する。`brokerUrl` は `mqtt://` または `mqtts://` のホストと任意のポートを指定する。`topic` はワイルドカードを含まない一つの送信先。無認証の接続では `username` と `password` を省略できる。`mqtts://` はサーバー証明書を検証し、必要に応じて `tls.ca` に信頼する CA、`tls.cert` と `tls.key` にクライアント証明書と秘密鍵の PEM データを指定できる。

| メソッド | Promise の挙動 |
|---|---|
| `connect()` | ブローカーが接続を承認すると履行する。同時に呼ぶと同じ Promise を返す。接続拒否、TLS エラー、切断、タイムアウト、接続中の `close()` で拒否する。 |
| `publish(payload, timestampUs)` | 接続の確立後に `Buffer` を送信する。既定の v3 モードでは epoch マイクロ秒の `bigint` を第2引数に指定する。引数の不正、通信エラー、切断、タイムアウト、送信完了前の `close()` で拒否する。 |
| `close()` | 未送信や応答待ちの操作がある場合はそれらを拒否して接続を閉じる。操作がなければ MQTT の DISCONNECT を送り、トランスポートの終了を待つ。複数回呼ぶと同じ Promise を返し、後始末に失敗した場合は拒否する。 |

`timeoutMs` の既定値は 10,000 ミリ秒で、接続、各送信、通常の切断に適用する。切断やタイムアウト後に送信を再開する場合は、新しい Writer を作成する。再接続と再送は呼び出し側が管理する。接続を失った場合は、ブローカーがパケットを受け取っている可能性がある。

| `qos` | `publish()` が履行する時点 |
|---|---|
| `0` | クライアントがパケットをローカルの送信ストリームに書き出した時点 |
| `1`（既定値） | ブローカーから `PUBACK` を受け取った時点 |
| `2` | ブローカーとの交換が `PUBCOMP` で完了した時点 |

購読者の受信や処理の完了は、アプリケーション側で別途確認する。

## MQTT Reader

`new MessageReader({ brokerUrl, topics, clientId, username, password, tls, qos, timeoutMs, reconnectPeriodMs, queueCapacity, maxQueueBytes, userDataOnly })` は MQTT 3.1.1 の購読を行う。接続先と認証・TLS の設定は Writer と共通。`topics` は1つのトピックフィルターまたはその配列で、`+` と `#` を使用できる。購読で要求する `qos` は 0・1・2 で、既定値は 1。

| メソッド | Promise の挙動 |
|---|---|
| `connect()` | 初回の接続と全フィルターの購読確認（SUBACK）が完了すると履行する。初回の接続拒否、購読拒否、切断、タイムアウト、接続中の `close()` で拒否する。初回の Promise をインスタンス内で共有する。 |
| `read()` | 初回の `connect()` が完了した後、`{ topic, timestampUs, payload }` を受信順に返す。`topic` は受信したトピック名、`payload` は `Buffer`。`timestampUs` は v3 では epoch マイクロ秒の `bigint`、生データでは `null`。正常終了時は待機中および後続の読み取りに `null` を返し、購読拒否で終了した場合はエラーで拒否する。 |
| `close()` | 未読メッセージを破棄し、待機中の読み取りと再接続を終了する。複数回呼ぶと同じ終了 Promise を返す。 |

初回の購読以降に切断した場合は、`reconnectPeriodMs`（既定値 1,000 ミリ秒）の間隔で接続を試み、新しいセッションで全フィルターを再購読する。切断中もキューの内容を読める。キューが空の場合の `read()` は受信まで待機する。クリーンセッションのため、切断中に配信されたメッセージは欠落し得る。再購読をブローカーが拒否した場合は Reader を終了し、読み取りを拒否する。`timeoutMs` の既定値は 10,000 ミリ秒で、初回接続と購読の合計、再接続時の各接続・購読、通常の切断に適用する。

受信キューの上限は `queueCapacity`（既定値 256 件）と `maxQueueBytes`（既定値 16 MiB、ペイロードの合計）。待機中の読み取りがあれば直接渡し、それ以外で上限を超える場合は新着メッセージを破棄する。このとき `messageError` イベントで `{ topic, error }` を通知し、`error.code` は `ERR_SINETSTREAM_QUEUE_FULL` になる。破損・未対応パケットも破棄し、同じイベントで `V3DecodeError` を通知する。どちらの場合も購読と既存キューの受信順は維持する。

## 生ペイロード互換モード

`MessageWriter` と `MessageReader` のコンストラクターに `userDataOnly: true` を指定すると、公式 Python 版の `user_data_only=True` と同様に、圧縮・ペイロード暗号化なしで MQTT ペイロードの `Buffer` をそのまま送受信する。省略時と `false` は v3。モードはインスタンスの作成時に固定し、生データの先頭が v3 マーカーでも全バイトを保持する。

- 生データの `publish(payload)` は `Buffer` を受け取る。共通の呼び出しで第2引数を渡した場合も、MQTT ペイロードには `payload` だけを送る。
- 生データの `read()` は `{ topic, timestampUs: null, payload }` を返す。`null` は v3 の送信時刻が存在しないことを表す。終了時は戻り値全体が `null` になる。既存データに含まれる観測時刻の解釈はアプリケーションが担当する。
- 両クラスで `clientId` を指定できる。省略時は MQTT クライアントが生成する。地図・DB の各プロセスで生データ用と v3 用の Reader を別々に起動する場合は、接続ごとに固有の ID と重複しないフィルターを設定する。

| 受信モード | 購読フィルターと購読 ACL の例 |
|---|---|
| 生データ | `obs/v1/+/+/senml-json`、`obs/v1/+/+/senml-cbor` |
| v3 | `obs/v1/+/+/sinetstream-v3` |

同一ブローカーで、地図・DB の生データ用接続には生データ側の両フィルター、v3 用接続には v3 側のフィルターで購読を許可する。送信元の資格情報には、対応する形式の具体的な送信先トピックへの publish を許可する。トピック末尾と SenML の扱いはアプリケーション側で決める。[README の設定例](../README.md#生ペイロードと-v3-を同時に受信する)

## 合格条件

| 方向 | 照合項目 |
|---|---|
| 公式 Python → Node.js | 時刻、長さ、ペイロードの全バイト |
| Node.js → 公式 Python | 同一の入力について復元結果を照合。固定ベクトルでは符号化結果も比較 |
| MicroPython → Node.js | 生成元と実行環境を記録した実出力で時間と全バイトを照合 |
| MQTT 経由 | 送受信トピック、時刻、値が一致し、独立した2つの Reader が受信できる |

正常系は空値、NUL・非UTF-8を含む値、複数長の値、マイクロ秒精度の時刻を含む。コーデック単体では負数と64ビット境界も確認する。異常系は切断された入力、異なる指紋、未対応の鍵バージョン、範囲外または不整合な長さを含む。Node.js 同士の往復のみで他言語互換を判定しない。

## Python 版の基準データ

[基準データ](../test/fixtures/v3-python.json) の各ケースは入力の `timestampUs`（epoch マイクロ秒の10進文字列）と `payloadHex`、期待する v3 パケット全体の `wireHex` を持つ。空値、埋め込み NUL、非 UTF-8、ペイロード長が Avro の可変長表現で1バイトから2バイトに変わる 63 / 64 バイトの境界、負の時刻、符号付き64ビット時刻の両端を収録する。固定時刻 `1700000000123456` は秒未満のマイクロ秒を含む。

生成スクリプトは固定コミットの公式 `Marshaller` と `Packet` を直接呼ぶ。実行時依存は [requirements.txt](../test/interop/requirements.txt) に固定し、Python 3.12.14 と `avro-python3` 1.10.2 で生成を確認した。リポジトリのルートから以下を実行する。

```bash
python3 -m venv .venv
source .venv/bin/activate
python3 -m pip install -r test/interop/requirements.txt
python3 scripts/v3-fixtures.py generate
python3 scripts/v3-fixtures.py check
```

PR の CI は `check` を実行し、再生成した JSON がコミット済みの基準データと一致すること、公式 `Packet` と `Unmarshaller` で全ケースの時刻とペイロードを復元できることを確認する。

## Node.js コーデックの双方向試験

同じ Python 環境を使い、リポジトリのルートで以下を実行する。標準ではパッケージ名 `sinetstream-nodejs` から `encode` と `decode` を読み込む。同じ API を持つ別の CommonJS モジュールを試す場合は `--` に続けてファイルパスを指定できる。

```bash
npm ci
npm run test:interop
```

試験は Node.js が公式 Python 版のパケットの時刻とペイロード全体を読み取れることを確認する。逆方向は Node.js が生成したパケットを公式 Python 版で読み取り、時刻とペイロードに加えてパケット全体も基準データと照合する。PR の CI では Python の基準データを再生成して照合した後、Node.js 24 で双方向試験を実行する。

## MQTT の双方向試験

Python 3.12 と Node.js 24 を使うと、PR の CI と同じ環境で実行できる。Python MQTT プラグインはコアと同じ参照コミットに固定している。各方向の試験はループバック上の空きポートで個別に Aedes を起動する。テストは終了時にクライアント、ブローカー、Python 子プロセスの終了を待ち、タイムアウト時も後始末を行う。

```bash
python3 -m venv .venv
source .venv/bin/activate
python3 -m pip install -r test/interop/requirements-mqtt.txt
npm ci
npm run test:interop:mqtt
```

両方向とも QoS 1 で送信する。v3 はトピック、epoch マイクロ秒の時刻、ペイロードの全バイトを照合する。生ペイロード互換モードは JSON、CBOR、空データ、NUL・非 UTF-8、v3 マーカーで始まるバイト列のトピックと全バイトを照合する。Python Reader の MQTT 生データ時刻は参照版で `0`、Node.js Reader は `null` を返す。

- `npm run test:interop:mqtt-writer` は公式 Python `MessageReader` の購読を待ち、Node.js `MessageWriter` が送る7件を照合する。
- `npm run test:interop:mqtt-reader` は公式 Python `MessageWriter` が送る先頭6件を独立した2つの Node.js `MessageReader` で照合する。片方を閉じた後は、残る Reader で最後の1件を照合する。Python 側では `Decimal` でマイクロ秒を秒に変換する。

`npm test` の混在試験では同一ブローカー上で生 JSON・生 CBOR・v3 を交互に送り、各 Reader の受信列と v3 の破損通知を確認する。MicroPython の採取データを使う #8 の再生試験でも、地図相当と DB 相当のそれぞれを生データ用・v3 用の Reader で構成する。[受け入れ試験](micropython-acceptance.md)

README の最小送受信例は `npm test` で検証する。試験は隔離した Aedes に対して実際のサンプルを実行し、受信結果の JSON を照合する。[最小送受信例](../README.md#mqtt-の最小送受信例)

公式 MicroPython Writer の実出力、ホストでの新旧混在・片系停止の確認結果、Optimist と M5Stack での試験手順は受け入れ試験の記録を参照する。[MicroPython Writer と Optimist の受け入れ試験](micropython-acceptance.md)
