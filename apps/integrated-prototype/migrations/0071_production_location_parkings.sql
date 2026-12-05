-- ロケ地の下の駐車場を1件ずつの行で持つ（会社ルートの plans/2026-11-22-location-parking.md の手順2。代表の判断1〜7 は既定のとおり）。
-- 足すだけの移行: 1表を作る。既存の表（production_locations ほか）の列・制約は変えない。ロケ地の「駐車場」の欄（自由な文字）は残す。番号 0071 は仮（調整役が決める）。
--
-- production_location_parkings: ロケ地1か所の駐車場。番号（parking_no。1から）が並び順。項目は地点名・住所・地図のリンク・メモだけ
--   （料金・拠点からの距離・車の高さの注意はメモに書く。brain D-049 の決定6）。QR コードは地図のリンクから画面で描き、画像は持たない。
--   書くのは制作の保存（PUT /api/production/:workId）だけで、作品の分を消して入れ直す（ロケ地と同じ）。ロケ地を消すと一緒に消える。
--   地図のリンクは https:// で始まるものだけ（javascript: などの別の種類のリンクを画面で開かせない）。1つのロケ地の件数の上限（20）はアプリが守る。
--
-- トリガーは持たない（ロケ地と同じく直してよい行）。形の CHECK は GLOB を使わない。手元の SQLite（src/db.mjs）は作るだけの文なので毎回当てる。

CREATE TABLE IF NOT EXISTS production_location_parkings (
 org_id INTEGER NOT NULL,
 work_id INTEGER NOT NULL,
 location_key TEXT NOT NULL,
 parking_no INTEGER NOT NULL CHECK(typeof(parking_no)='integer' AND parking_no>0),
 name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 160),
 address TEXT CHECK(address IS NULL OR length(address) BETWEEN 1 AND 500),
 map_url TEXT CHECK(map_url IS NULL OR (length(map_url) BETWEEN 9 AND 1000 AND substr(map_url,1,8)='https://')),
 note TEXT CHECK(note IS NULL OR length(note) BETWEEN 1 AND 1000),
 PRIMARY KEY(org_id,work_id,location_key,parking_no),
 FOREIGN KEY(org_id,work_id,location_key) REFERENCES production_locations(org_id,work_id,key) ON DELETE CASCADE
);
