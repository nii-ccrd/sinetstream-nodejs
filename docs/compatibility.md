# v3 互換仕様と試験

## 参照版

- [Python 参照版](https://github.com/nii-gakunin-cloud/sinetstream/tree/11649b25224a5c520780762936f2cff496a57ec9/python/src/sinetstream) の packet.py、marshal.py、api.py。バージョン間の差異は[公式の互換性ガイド](https://www.sinetstream.net/docs/userguide/compat.html)を参照する。
- [MicroPython 参照版](https://github.com/nii-gakunin-cloud/sinetstream-upython/tree/5e725da9a41cb5d345c9f5636752eae92e5dc153/src/sinetstream) の同名ファイル。更新する際は生成済みデータの差分を確認する。

## 初版のワイヤ形式

圧縮なし、ペイロード暗号化なしの v3 を対象とする。外側は4バイトのマーカー DF 03 00 00 と2バイトのビッグエンディアン鍵バージョン 00 00。続いて Avro single-object マーカー C3 01、固定スキーマ指紋の8バイト 1F 9C 0C 91 EB 33 66 4F、その後に Avro long の tstamp と Avro bytes の msg を順に格納する。tstamp は epoch マイクロ秒で、Avro の long のバイナリ符号化を使う。msg の内容はアプリケーションが決める。圧縮の有無は送受信側で合わせる。

## 合格条件

| 方向 | 照合項目 |
|---|---|
| 公式 Python → Node.js | 時刻、長さ、ペイロードの全バイト |
| Node.js → 公式 Python | 同一の入力について復元結果を照合。固定ベクトルでは符号化結果も比較 |
| MicroPython → Node.js | 生成元と実行環境を記録した実出力で時間と全バイトを照合 |
| MQTT 経由 | 送受信トピック、時刻、値が一致し、独立した2つの Reader が受信できる |

正常系は空値、NUL・非UTF-8を含む値、複数長の値、マイクロ秒精度の時刻を含む。コーデック単体では負数と64ビット境界も確認する。異常系は切断された入力、異なる指紋、未対応の鍵バージョン、範囲外または不整合な長さを含む。Node.js 同士の往復のみで他言語互換を判定しない。
