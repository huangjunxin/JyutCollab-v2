# 泛粵字表資料升級

泛粵字表寫入使用 MongoDB 事務。資料庫須運行在可用的副本集或分片叢集，應用和升級工具使用具備資料讀寫、事務及索引管理權限的連線帳戶。副本集的連線字串包含所有節點及 replicaSet 名稱；啟動服務後先檢查主節點狀態：

```sh
mongosh "$FAANJYUT_MONGODB_URI" --eval 'rs.status().ok'
```

新建自管副本集時，各節點以相同的 `--replSet` 名稱啟動 `mongod`；按部署的節點位址執行 `rs.initiate()`，待選出主節點後再連接應用。既有副本集沿用部署管理系統的啟動方式。分片叢集使用 `mongos` 連線並檢查叢集狀態。

執行以下命令前設定 `FAANJYUT_MONGODB_URI` 和 `FAANJYUT_DB_NAME`。升級工具也接受 `MONGODB_URI`。準備 MongoDB Database Tools，並在維護期間停止整個應用的寫入和背景任務，直至核對完成。升級涉及共用的詞條、方音和編輯歷史集合。

## 備份與升級

1. 以 `PanJ2MongoDB.py` 匯出完整字表，將匯出目錄複製至執行升級工具的環境。
2. 備份整個目標資料庫，連同索引定義，並將備份存放於獨立位置：

   ```sh
   mongodump --uri "$FAANJYUT_MONGODB_URI" --db "$FAANJYUT_DB_NAME" --out "$DB_BACKUP_DIR"
   ```

   `DB_BACKUP_DIR` 指向新的資料庫備份目錄。先在獨立資料庫演練還原，核對資料與索引。

3. 執行預演，核對資料庫名、校驗結果和各集合的新增、既有及更新數量：

   ```sh
   npx tsx scripts/upgrade-faanjyut.ts --input "$EXPORT_DIR"
   ```

4. 指定尚未存在的升級備份目錄並執行：

   ```sh
   npx tsx scripts/upgrade-faanjyut.ts --input "$EXPORT_DIR" --apply --backup "$UPGRADE_BACKUP_DIR" --confirm-db "$FAANJYUT_DB_NAME"
   ```

   工具先將下列集合完整備份為逐行 Extended JSON，並在 `manifest.json` 記錄資料庫名和各集合筆數：`lexemes`、`entries`、`external_etymons`、`faanjyut_columns`、`faanjyut_cell_states`、`faanjyut_comments`、`faanjyut_links`、`faanjyut_row_gates`、`faanjyut_row_history`、`faanjyut_cell_history`、`faanjyut_leases`、`faanjyut_mutations`、`faanjyut_presence`、`faanjyut_events`、`faanjyut_import_batches`、`faanjyut_export_batches`、`edit_histories`。完成後 `upgrade-summary.json` 記錄來源雜湊及各集合結果。

5. 審閱索引計劃並應用：

   ```sh
   npm run migrate:faanjyut-indexes -- --dry-run
   npm run migrate:faanjyut-indexes -- --apply --confirm-write "$FAANJYUT_DB_NAME"
   ```

   生產環境的 apply 命令另加 `--environment production --confirm-production`。升級工具亦會建立格租約 `(lexemeId, columnId)`、修改請求 `(userId, mutationId)`、在線狀態 `(userId, sessionId)` 唯一索引，以及租約、在線狀態、事件的到期索引和格歷史、行歷史的查詢索引。建立唯一索引若遇到重複資料，先檢查和處理重複記錄，再重跑升級；每次正式執行使用新的升級備份目錄。

6. 部署應用並啟動服務，檢查主表、欄設定、分類、協作編輯和人工修改過的詞條。再次執行預演核對待新增筆數，完成後恢復寫入。

## 回退

回退會將整個目標資料庫恢復至 `mongodump` 快照，包括共用資料與索引。先停止所有應用寫入和背景任務，核對連線、資料庫名和備份時間。以下命令先刪除整個目標資料庫，連同升級後新增的集合，再還原備份：

```sh
mongosh "$FAANJYUT_MONGODB_URI" --eval 'db.getSiblingDB(process.env.FAANJYUT_DB_NAME).dropDatabase()'
mongorestore --uri "$FAANJYUT_MONGODB_URI" --drop --nsInclude "$FAANJYUT_DB_NAME.*" "$DB_BACKUP_DIR"
```

核對集合筆數、主要索引及人工修改的詞條，部署升級前的應用版本並啟動服務，確認正常後恢復寫入。`UPGRADE_BACKUP_DIR` 的 Extended JSON 是升級前集合資料的另一份快照；其 `manifest.json` 可供核對筆數。若使用該目錄逐集合還原，須先確認所還原的完整集合及索引，然後以 `mongoimport --drop` 匯入，並從資料庫備份恢復相應索引。
