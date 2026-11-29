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
