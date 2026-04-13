# えび～にゃ商品券 取扱店舗マップ

個人利用向けの静的サイトです。公開ビューの店舗一覧からデータを取り込み、地図表示用の座標を付けて `index.html` だけで見られる構成にしています。

## 構成

- `index.html` / `styles.css` / `app.js`
  地図表示と絞り込み UI の本体です。
- `scripts/build_data.py`
  公開ビューから全件取得し、住所を地図用にジオコーディングして `data/stores.json` と `data/stores.js` を生成します。
- `data/geocode-cache.json`
  住所検索のキャッシュです。再実行時に同じ住所の再問い合わせを避けます。

## 使い方

1. PowerShell でこのフォルダに移動します。
2. `python .\scripts\build_data.py`
3. 生成後に `index.html` をブラウザで開きます。

`data/stores.js` を直接読み込むので、簡単な個人利用ならローカルファイルのままでも動きます。

## 更新

掲載店舗が変わったら、再度 `python .\scripts\build_data.py` を実行してください。

## 利用している無料サービス

- 店舗データ: kViewer 公開ビュー
- 地図タイル: 地理院タイル
- 住所ジオコーディング: 国土地理院の住所検索 API
- 地図描画: Leaflet
