# SmartPharma｜偏鄉智慧藥局聯合調度與安全原型系統

**串聯偏鄉特約藥局庫存、天候安全水位與疾管署疫情趨勢，協助偏鄉在道路中斷前完成預警備藥與跨店調撥。**｜桃園市大溪／復興區場景 PoC

> **定位與限制**：本專案為概念驗證（Proof of Concept），藥品、庫存、處方與刷卡金流皆為合成模擬資料；疾管署季節趨勢圖使用公開歷史就診人次。展示中的角色切換僅供合成情境測試，對外提供正式醫療服務前仍須實作完整身分驗證（AuthN）與角色授權（AuthZ）。

---

## 專案概述（Project Overview）

偏鄉地區藥局據點分散、單店備藥量有限，一旦遇上豪雨或颱風造成山區道路中斷，慢性病患領藥與急性用藥調度往往面臨斷鏈風險。**SmartPharma** 將「居民慢箋預約」、「藥師跨店調撥」、「司機物流配送」與「衛生局全區監控」整合於單一平台，並結合 **Open-Meteo 即時降雨預報**與**疾管署開放資料 ETL**，於天候惡化前自動調高安全庫存係數（1.5x／2.0x）並觸發低水位自動補貨請求。

**設計原則**：

- **預警優先於事後搶救**：依天候與季節性疾病趨勢提前拉高偏鄉安全水位。
- **資料一致性**：跨店庫存同步與調撥寫入採 SQLite 序列化交易，失敗自動回滾。
- **本機服務安全邊界**：Express 5 僅綁定 `127.0.0.1`，阻擋靜態下載資料庫與後端原始碼。
- **誠實標示**：未執行疾管署 ETL 時明確標註示意資料，不偽造真實統計。

---

## 研究背景與開發目的（Motivation & Purpose）

偏鄉醫療與藥事服務長期面臨三大痛點：**資訊孤島**（各藥局不知鄰近站點庫存）、**氣候脆弱性**（強降雨易中斷山區物流）、**季節性用藥波動**（流感、腸病毒、腹瀉高峰難以提前備藥）。

本專案旨在驗證一套結合開放氣象／疫情資料與跨店雙向調撥的系統架構，同時在 Web 原型階段即導入基本的本機服務防護（Loopback 綁定、Host/Origin 檢查、靜態檔案白名單與交易原子性），避免原型系統暴露資料庫檔案或產生競態錯誤。

---

## 主要功能（Key Features）

| 功能 | 說明 | 狀態 |
|---|---|---|
| 四角色工作區 | 居民慢箋預約、藥師庫存與審核、司機配送任務、衛生局全區調度追蹤 | Implemented (PoC 模擬資料) |
| 跨店雙向調撥 | 缺藥站點向鄰近有庫存藥局申請調撥（待審核 → 已核准出庫 → 專車配送中） | Implemented |
| 天候動態安全水位 | 支援晴天 / 大雨 (1.5x) / 颱風 (2.0x) 或自動讀取 Open-Meteo 復興區預報 | Implemented |
| 低水位自動補貨 | 跌破安全水位時自動向最近有庫存藥局發起調撥，並防止重複發單 | Implemented |
| 疾管署疫情 ETL | `fetch_cdc_data.py` 下載並彙整近 5 年流感／腸病毒／腹瀉月度趨勢 | Implemented |
| 相似替代藥建議 | 原藥缺貨時提示同成分或同類替代品項 | Implemented |

---

## 沒有 SmartPharma vs 有 SmartPharma（Before vs After）

| 面向 | 沒有 SmartPharma（傳統偏鄉調度） | 有 SmartPharma（本系統設計） |
|---|---|---|
| **跨店庫存掌握** | 仰賴電話或人工逐店詢問，耗時且容易漏失即時餘量 | 單一平台即時檢視各特約藥局庫存與低水位警示 |
| **極端天候應變** | 道路中斷後才發現缺藥，緊急調度成本高且延誤用藥 | 結合 Open-Meteo 預報自動調高安全水位 1.5x–2.0x，提前補貨 |
| **季節性備藥決策** | 僅憑經驗估計備藥量 | 整合疾管署近 5 年各縣市就診趨勢 ETL，輔助判斷季節高峰 |
| **庫存異動一致性** | 人工登帳或簡易表單容易重複發單、扣帳不同步 | SQLite 序列化原子交易，失敗自動回滾並避免重複調撥 |
| **原型服務安全性** | 開發用伺服器常綁定 `0.0.0.0` 或直接暴露 `.sqlite`／原始碼 | 嚴格綁定 `127.0.0.1`、靜態檔案白名單阻擋 DB 下載、寫入驗證同源 |

---

## 系統畫面（Screenshots）

> 以下畫面取自本機 PoC；庫存與調撥為合成示範資料，季節趨勢圖來自疾管署公開歷史就診人次。

![疾管署季節趨勢](docs/screenshots/seasonal-cdc.jpg)

| 角色登入與居民預約 | 颱風警戒模式（安全庫存 2.0x） |
|---|---|
| ![居民首頁](docs/screenshots/buyer.jpg) | ![颱風模式](docs/screenshots/pharmacist-typhoon.jpg) |
| **藥師審核同業調撥** | **衛生局全區調撥追蹤** |
| ![藥師審核](docs/screenshots/pharmacist-review.jpg) | ![衛生局追蹤](docs/screenshots/admin-dispatch.jpg) |

---

## 系統架構與流程設計（Architecture & Workflows）

### 系統與本機安全架構

![SmartPharma 系統與本機安全架構](docs/diagrams/system-architecture.svg)

### 偏鄉預警補貨與跨店調撥流程

![SmartPharma 偏鄉預警補貨與跨店調撥流程](docs/diagrams/core-workflow.svg)

---

## 資安防護設計（Security Controls）

| 防護層面 | 實作機制與邊界 | 對應模組／檔案 |
|---|---|---|
| **Loopback 與 Host/同源驗證** | Express 5 僅監聽 `127.0.0.1`，驗證 `Host` 標頭，並要求庫存同步、調撥同步與重設等寫入請求來自同源（缺少來源回傳 `403`） | [`server.js`](server.js) |
| **靜態檔案白名單** | 僅開放首頁與指定 JS/CSS；`.sqlite`、`.sql` 結構檔與後端原始碼一律回傳 `404` 防止下載 | [`server.js`](server.js) |
| **交易原子性與資源上限** | SQLite 同步與重設採序列化執行與交易回滾（失敗維持資料完整）；API 停用快取且 JSON 請求上限為 10 MB | [`server.js`](server.js) |
| **參數化 ETL 寫入** | `fetch_cdc_data.py` 使用參數化 SQL 查詢與單一交易整批更新 `disease_monthly` | [`fetch_cdc_data.py`](fetch_cdc_data.py) |
| **依賴安全檢查** | 更新依賴後執行 `npm audit --omit=dev` 回報 0 項已知漏洞 | [`package.json`](package.json) |

> **已知限制**：本機測試已驗證首頁/API 正常、原始碼與 DB 檔回傳 404、缺 Origin 寫入回傳 403 與交易回滾完整；但展示中的角色切換僅供合成資料情境，正式上線仍須補齊帳號認證與 RBAC 授權。

---

## 快速開始（Quick Start）

```bash
# 1. 安裝 Node.js 依賴並建立模擬資料庫
npm install
node init_db.js

# 2.（選用）下載疾管署開放資料寫入 database.sqlite
pip install truststore              # od.cdc.gov.tw 憑證鏈需使用系統憑證庫
python fetch_cdc_data.py            # 離線重建可加 --offline

# 3. 啟動本機伺服器（僅監聽 127.0.0.1:3000）
node server.js
```

開啟 `http://127.0.0.1:3000` 即可體驗四種角色工作區。
