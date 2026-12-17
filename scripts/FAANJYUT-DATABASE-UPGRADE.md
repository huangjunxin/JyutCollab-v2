# 泛粵字表資料庫升級

已有正式匯入批次的 MongoDB 使用 `npm run db:migrate`。工具讀取現有集合，同時處理資料和索引。無須原始 Excel、轉換工具或匯出包。全新資料庫的首次匯入另用 `seed:faanjyut`。

## 資料如何保存

| 內容 | 來源 |
| --- | --- |
| 綜合音、代表字、釋義、語法、詞場等 | `lexemes.meta`，取原文而非顯示用的正規化字形 |
| 域內讀音 | `entries.phonetic.original` |
| 域外讀音 | `external_etymons` 存解析結果，格內保留整段原文及對應關係 |
| 原文差異、未投影的資料列、明確標記、批註定位和人工編輯版本 | `faanjyut_cell_states` |
| 討論、編輯歷史 | 批註和歷史集合 |

未建立格記錄也可顯示、搜尋及編輯。明確清空、還原空格和「無此詞」優先於主資料。只有批註的空格仍可補錄。新匯入會略過無批註的試算表輔助計算列。已有格記錄全部保留。

## 預演

使用新版原始碼和包含開發依賴的 npm 安裝目錄。MongoDB 須為副本集或分片叢集。將應用實際使用的連線字串透過環境變數傳入，URI 中須包含目標庫名。工具直接讀取終端環境，請勿把密碼寫入版本庫。

```sh
export FAANJYUT_MONGODB_URI="${NUXT_MONGODB_URI:-$MONGODB_URI}"
export FAANJYUT_DB_NAME="test"
npm run db:migrate -- --environment production --dry-run
```

將範例中的 `test` 換成實際庫名。核對叢集、庫名、原始工作簿名、批次編號、原匯入跳過的行數和索引清單。未指定 `--apply` 時只讀取資料。演練使用還原到獨立副本集的資料庫，連線及庫名指向副本，環境選 `local`。

- 工具識別舊表的資料列，補上欄位對應，啟用原先跳過的標、訓、舊例音及參考義。保留自訂欄名、顏色、寬度與權限。
- 依原始欄名修正「孖胎潛在」和「導向」的來源。只為沒有格記錄、未經人工修改且欠缺轉指的詞條補入原有導向值。
- 建立缺少的索引。移除格狀態集合過去的單列詞條索引、來源位置索引、投影詞條索引及編輯標誌索引。保留兩個唯一索引、列查詢索引、批次索引和自訂索引。
- 原匯入跳過的行，以及未保存的標、訓、IDS、擬構等原文須另行核對。缺少資料時留空。補錄時按詞條鍵和欄位含義比對，勿按另一版試算表的行列位置覆蓋。

## 正式升級

暫停應用寫入和背景任務。先用 MongoDB Database Tools 備份整個資料庫和索引，驗證可在獨立環境還原。備份存放在應用目錄以外的受限位置。下例使用 Bash。

```sh
set -eu
umask 077
BACKUP_ROOT="$(mktemp -d "$HOME/faanjyut-backup.XXXXXXXX")"
mongodump --uri "$FAANJYUT_MONGODB_URI" --db "$FAANJYUT_DB_NAME" --out "$BACKUP_ROOT/dump"
```

備份核對完成後執行一次升級。每次使用尚未建立的 `--backup` 子目錄。

```sh
npm run db:migrate -- --environment production --apply \
  --confirm-production --confirm-db "$FAANJYUT_DB_NAME" \
  --backup "$BACKUP_ROOT/upgrade"
```

工具在寫入前保存 `before.json`，記錄要變更的欄位、引用、轉指目標和索引。索引操作先執行，資料更新在同一個事務中完成。工具會重新計算計劃，待處理項目歸零後寫出 `completed.json`。無須再執行全量索引同步。

部署新版應用，確認連線指向相同資料庫，編輯開關為 `NUXT_FAANJYUT_WRITE_ENABLED=true`。驗證主表、進度、搜尋、備註、人工修改過的讀音和協作鎖，完成後恢復寫入。

## 失敗時

保持停寫，查閱錯誤和預演結果。索引操作獨立於資料事務，已成功的索引操作會保留。修正問題後可重新預演並以新備份目錄重跑。需要完整回退時，將整庫備份還原至獨立資料庫，核對資料和索引後讓原版應用指向還原庫。保留升級現場至驗收完成。
