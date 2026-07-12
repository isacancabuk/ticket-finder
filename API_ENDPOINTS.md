# API ENDPOINTS MAP

This document maps all the external and region-specific API endpoints queried by the Ticket Availability Checker codebase. It lists each component, the files responsible for the requests, HTTP methods, headers, payload structures, credentials/token requirements, and harvesting mechanisms.

---

## 🗂️ Quick Reference Summary

| Region / Domain | Service Type | Endpoint Template | File | Method |
| :--- | :--- | :--- | :--- | :--- |
| **UK** (United Kingdom) | Availability | `/api/quickpicks/{eventId}/list` | [fetch-uk.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/fetchers/fetch-uk.js) | `GET` |
| **UK** (United Kingdom) | Manifest | `/sdk/static/manifest/v1/{eventId}` | [fetchUKManifestSections.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/manifests/fetchUKManifestSections.js) | `GET` |
| **FR** (France) | Séance | `/api/liste-seance/manifestation/idmanif/{eventId}/idtier/{partnerId}` | [fetch-fr.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/fetchers/fetch-fr.js) | `GET` |
| **FR** (France) | Pricing Grid | `/api/grille-tarifaire/ism/{seanceId}/{partnerId}` | [fetch-fr.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/fetchers/fetch-fr.js) | `POST` |
| **FR** (France) | Seating Map | `/api/ism/donnee-plan-interactif/...` | [fetch-fr.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/fetchers/fetch-fr.js) | `POST` |
| **FR** (France) | Resale Lot | `/api/seance/lotbilletrevente/...` | [fetch-fr.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/fetchers/fetch-fr.js) | `POST` |
| **EU Map** (DE, ES, NL, BE, etc.) | Availability | `/api/v2/TM_{REGION}/availability/{eventId}` | [runQueryGroup.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/services/runQueryGroup.js) | `GET` |
| **EU Map** (DE, ES, NL, BE, etc.) | Manifest | `/api/v2/TM_{REGION}/manifest/{eventId}` | [fetchSEManifestSections.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/manifests/fetchSEManifestSections.js) | `GET` |
| **MX** (Mexico) | Availability | `/api/quickpicks/{eventId}/list` | [fetch-mx.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/fetchers/fetch-mx.js) | `GET` |
| **MX** (Mexico) | Manifest | `/sdk/static/manifest/v1/{eventId}` | [fetchMXManifestSections.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/manifests/fetchMXManifestSections.js) | `GET` |
| **FIFA** (Resale) | Metadata Page | `/secure/selection/event/seat/performance/{perfId}` | [fetch-fifa.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/fetchers/fetch-fifa.js) | `GET` |
| **FIFA** (Resale) | Availability | `/tnwr/v1/secure/seatmap/availability` | [fetch-fifa.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/fetchers/fetch-fifa.js) | `GET` |
| **HU** (Hungary - Funcode) | Availability | `/events/{eventId}/seating-plan/availability` | [fetch-hu.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/fetchers/fetch-hu.js) | `GET` |
| **IT** (TicketOne) | SeatMap/Details | `/seatmap/api/public/seatmap/ev-{eventId}` | [fetch-ticketone.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/fetchers/fetch-ticketone.js) | `GET` |
| **IT** (TicketOne) | Seat Availability | `/seatmap/api/public/availability/ev-{eventId}` | [fetch-ticketone.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/fetchers/fetch-ticketone.js) | `GET` |
| **ANDRE** (Andre Rieu Paylogic) | Sales / Storefront | `/sales/{eventId}` & `/storefront` | [fetch-andre.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/fetchers/fetch-andre.js) | `GET` |
| **IT** (Ticketmaster Italy) | Availability/Map | `/biglietti-web/event-schedules/{eventId}/map` | [fetch-it.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/fetchers/fetch-it.js) | `GET` |
| **IT Shop** (Shop TM Italy) | Seat Availability | `/mapHandler.json` | [fetch-it-shop.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/fetchers/fetch-it-shop.js) | `POST` |
| **FANSALE** (Fansale IT) | Availability | `/json/offers/{eventId}` | [fetch-fansale.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/fetchers/fetch-fansale.js) | `GET` |
| **FX** (Exchange rates) | Frankfurter API | `https://api.frankfurter.dev/v1/latest` | [fxService.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/services/fxService.js) | `GET` |
| **Telegram** | Notifications | `https://api.telegram.org/bot{token}/sendMessage` | [sendTelegramMessage.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/services/sendTelegramMessage.js) | `POST` |

---

## 🇬🇧 Ticketmaster UK

### 1. Seating Availability API
- **File:** [fetch-uk.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/fetchers/fetch-uk.js)
- **Endpoint:** `https://www.ticketmaster.co.uk/api/quickpicks/{eventId}/list`
- **Method:** `GET`
- **Query Parameters:**
  - `sort`: `best`
  - `offset`: Pagination offset index
  - `qty`: Minimum seats desired (`minSeats`)
  - `defaultToOne`: `true`
  - `promoted`: `primary`
  - `primary`: `true`
  - `resale`: `true`
- **Headers:**
  ```json
  {
    "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
    "Accept": "application/json, text/plain, */*",
    "Referer": "https://www.ticketmaster.co.uk/",
    "Origin": "https://www.ticketmaster.co.uk",
    "Cookie": "TM_UK_COOKIE"
  }
  ```
- **Requirements & Credentials:**
  - **Type:** Static / Manual.
  - **Source:** Loaded from `process.env.TM_UK_COOKIE` inside `.env`.
  - **Harvester:** None. No automated harvesters exist for the UK region; when cookies expire (resulting in 401/403 blocks), they must be refreshed and updated manually in `.env`.
  - **Token Requirements:** None.

### 2. Seating Manifest API
- **File:** [fetchUKManifestSections.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/manifests/fetchUKManifestSections.js)
- **Endpoint:** `https://pubapi.ticketmaster.co.uk/sdk/static/manifest/v1/{eventId}`
- **Method:** `GET`
- **Headers:** Same as above
- **Requirements & Credentials:** Same as Seating Availability API (uses the static `TM_UK_COOKIE`).

---

## 🇫🇷 Ticketmaster France (FR)

### 1. Séance / Performance details API
- **File:** [fetch-fr.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/fetchers/fetch-fr.js)
- **Endpoints:**
  - Standard Manifestation URL: `https://www.ticketmaster.fr/api/liste-seance/manifestation/idmanif/{eventId}/idtier/{partnerId}?codLang=FR&codmodco=WEB`
  - Pack Event URL: `https://www.ticketmaster.fr/api/grille-tarifaire/pack/idpack/{eventId}/{partnerId}?codLang=FR&codCoMod=WEB`
  - ~~(Deprecated, returns 404)~~ Old URL: `https://www.ticketmaster.fr/api/grille-tarifaire/manifestation/idmanif/{eventId}/{partnerId}?codLang=FR&codCoMod=WEB`
- **Method:** `GET`
- **Headers:**
  ```json
  {
    "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
    "Referer": "https://www.ticketmaster.fr/",
    "Cookie": "TM_FR_COOKIE"
  }
  ```
- **Requirements & Credentials:**
  - **Type:** Dynamic / Automated (Harvester-backed).
  - **Source:** Dynamically fetched from harvested cookies if available, falling back to `process.env.TM_FR_COOKIE` inside `.env`.
  - **Harvester:** `fr-harvester.js` runs a background Puppeteer process using a dedicated session directory (`fr-session-puppeteer`). It reload-triggers pages to resolve Akamai challenges and save fresh credentials to `fr-cookies.json` to keep them active.
  - **User-Agent Alignment:** The scraper dynamically overrides the request's User-Agent string to match the exact browser configuration that generated the cookie.

### 2. Pricing Grid API
- **File:** [fetch-fr.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/fetchers/fetch-fr.js)
- **Endpoint:** `https://www.ticketmaster.fr/api/grille-tarifaire/ism/{seanceId}/{partnerId}?codCodMod=WEB&codLang=FR`
- **Method:** `POST` (empty body)
- **Requirements & Credentials:** Shares credentials/harvester state with the Séance API.

### 3. Interactive Seating Plan Data
- **File:** [fetch-fr.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/fetchers/fetch-fr.js)
- **Endpoint:** `https://www.ticketmaster.fr/api/ism/donnee-plan-interactif/{seanceId}/{partnerId}/{eventId}/WEB?ts={timestamp}`
- **Method:** `POST`
- **Payload:** URL-encoded or raw JSON payload.
- **Requirements & Credentials:** Shares credentials/harvester state with the Séance API.

### 4. Resale Lot API
- **File:** [fetch-fr.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/fetchers/fetch-fr.js)
- **Endpoint:** `https://www.ticketmaster.fr/api/seance/lotbilletrevente/manifestation/idmanif/{eventId}/seance/idseance/{seanceId}/{partnerId}`
- **Method:** `POST`
- **Payload:** URL-encoded.
- **Requirements & Credentials:** Shares credentials/harvester state with the Séance API.

---

## 🇪🇺 European Map-Based Regions (DE, ES, NL, BE, SE, CH, PL)

### 1. Seating Availability API
- **Files:** [runQueryGroup.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/services/runQueryGroup.js)
- **Endpoint Template:** `https://availability.ticketmaster.{domain}/api/v2/TM_{REGION}/availability/{eventId}?subChannelId=1`
- **Method:** `GET`
- **Headers:**
  ```json
  {
    "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
    "Accept": "application/json, text/plain, */*",
    "Referer": "https://www.ticketmaster.{domain}/",
    "Origin": "https://www.ticketmaster.{domain}",
    "Cookie": "TM_{REGION}_COOKIE"
  }
  ```
- **Requirements & Credentials:**
  - **Type:** Static / Manual.
  - **Source:** Loaded from regional environment variables (`TM_DE_COOKIE`, `TM_ES_COOKIE`, `TM_NL_COOKIE`, `TM_PL_COOKIE`, `TM_BE_COOKIE`, `TM_SE_COOKIE`, `TM_CH_COOKIE`) inside `.env`.
  - **Harvester:** None. No background harvesters run for standard EU map domains. Users must update regional cookies manually in `.env` if sessions expire.
  - **Token Requirements:** None.

### 2. Seating Manifest API
- **Files:** [fetchDEManifestSections.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/manifests/fetchDEManifestSections.js), etc.
- **Endpoint Template:** `https://availability.ticketmaster.{domain}/api/v2/TM_{REGION}/manifest/{eventId}`
- **Method:** `GET`
- **Requirements & Credentials:** Same as Seating Availability API.

---

## 🇲🇽 Ticketmaster Mexico (MX)

### 1. Seating Availability API
- **File:** [fetch-mx.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/fetchers/fetch-mx.js)
- **Endpoint:** `https://www.ticketmaster.com.mx/api/quickpicks/{eventId}/list`
- **Method:** `GET`
- **Query Parameters:**
  - `sort`: `price`
  - `offset`: Pagination index
  - `qty`: Minimum seats (`minSeats`)
  - `defaultToOne`: `true`
  - `primary`: `true`
  - `resale`: `true`
- **Headers:**
  ```json
  {
    "Cookie": "TM_MX_COOKIE"
  }
  ```
- **Requirements & Credentials:**
  - **Type:** Static / Manual.
  - **Source:** Loaded from `process.env.TM_MX_COOKIE` in `.env`.
  - **Harvester:** None.
  - **Token Requirements:** None.

### 2. Seating Manifest API
- **File:** [fetchMXManifestSections.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/manifests/fetchMXManifestSections.js)
- **Endpoint:** `https://pubapi.ticketmaster.com.mx/sdk/static/manifest/v1/{eventId}`
- **Method:** `GET`
- **Requirements & Credentials:** Same as Mexican Seating Availability API.

---

## ⚽ FIFA World Cup 2026 (Resale)

### 1. Performance Metadata / Product Scraper
- **File:** [fetch-fifa.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/fetchers/fetch-fifa.js)
- **Endpoint:** `https://fwc26-resale-usd.tickets.fifa.com/secure/selection/event/seat/performance/{eventId}/lang/en`
- **Method:** `GET`
- **Headers:**
  ```json
  {
    "Cookie": "AcpAT-*-Resale and security session cookies",
    "User-Agent": "Chromium signature",
    "X-Secutix-Host": "fwc26-resale-usd.tickets.fifa.com"
  }
  ```
- **Requirements & Credentials:**
  - **Type:** Dynamic / Automated (Harvester-backed).
  - **Source:** Loaded dynamically from `fifa-cookies.json`.
  - **Harvester:** `fifa-harvester.js` runs a background browser automation script. It resolves DataDome cryptographic protection barriers, manages the keep-alive loops (reloads pages every 2.5–3.5 mins to fire browser telemetry), and exports fresh cookies.
  - **Validation:** Validates that the critical `AcpAT-*-Resale` auth cookies are present.
  - **User-Agent Alignment:** The request header's User-Agent string is matched exactly to the Puppeteer instance that generated the file.

### 2. Seating Availability API
- **File:** [fetch-fifa.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/fetchers/fetch-fifa.js)
- **Endpoint:** `https://fwc26-resale-usd.tickets.fifa.com/tnwr/v1/secure/seatmap/availability`
- **Method:** `GET`
- **Requirements & Credentials:** Shares credentials/harvester state with the Performance Metadata API. Requires `productId` extracted dynamically from the metadata page.

---

## 🇭🇺 Funcode Hungary (HU)

### 1. Seating Availability API
- **File:** [fetch-hu.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/fetchers/fetch-hu.js)
- **Endpoint:** `https://ln.funcode.hu/events/{eventId}/seating-plan/availability?force_refresh=0`
- **Method:** `GET`
- **Headers:**
  ```json
  {
    "Cookie": "HUNGARY_COOKIE"
  }
  ```
- **Requirements & Credentials:**
  - **Type:** Dynamic / Harvester-backed.
  - **Source:** Managed dynamically by [huCookieProvider.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/utils/huCookieProvider.js).
  - **Harvester:** If credentials are stale or missing, `huCookieProvider.js` spins up a Puppeteer instance, navigates to the Funcode Hungarian portal, accepts consent items, solves simple anti-bot hurdles, and harvests active session cookies, saving them in memory/disk.
  - **Token Requirements:** None.

---

## 🇮🇹 TicketOne Italy (Eventim)

### 1. Seating Plan & Blocks API (SeatMapHandler)
- **File:** [fetch-ticketone.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/fetchers/fetch-ticketone.js)
- **Endpoint:** `{server}{mappingUrl}`
- **Method:** `GET`
- **Headers:**
  ```json
  {
    "User-Agent": "User-Agent resolved by token provider",
    "Referer": "https://www.ticketone.it/event/..."
  }
  ```
- **Requirements & Credentials:**
  - **Type:** Dynamic / Token-Signature Harvester.
  - **Source:** Managed by [ticketoneTokenProvider.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/utils/ticketoneTokenProvider.js).
  - **Harvester:** Runs a chromium browser in the background (using isolated profile `ticketone-session-puppeteer`). It loads the event page, accepts cookies, clicks the seating chart tab ("Scelta in pianta"), and extracts signed event parameters.
  - **Tokens & Signatures:** Extracts `seatmapOptions` which contains an active signed API payload (`additionalRequestParams`, security client tokens `cId`, `cType`).
  - **TTL / Expiry:** OAuth tokens/metadata remain cached for **60 minutes**. The specific API request signature (mandatory for Eventim public APIs) expires quickly and is re-harvested every **8 minutes** or immediately upon receiving a `403 Forbidden` status code.

### 2. Availability API
- **File:** [fetch-ticketone.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/fetchers/fetch-ticketone.js)
- **Endpoint:** `{server}{availabilityUrl}`
- **Method:** `GET`
- **Requirements & Credentials:** Shares credentials/signatures managed by the SeatMapHandler API.

---

## 🎻 Andre Rieu (Paylogic)

### 1. Sales API
- **File:** [fetch-andre.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/fetchers/fetch-andre.js)
- **Endpoint:** `https://shopping-api.protected.paylogic.com/sales/{eventId}`
- **Method:** `GET`
- **Description:** Pulls the event schema.
- **Requirements & Credentials:**
  - **Type:** Automated / Chained token exchange.
  - **Tokens:** Resolves and returns a dynamic JSON-LD response containing a temporary session JSON Web Token (`jwt_token`).
  - **Harvester:** None. The JWT token is fetched natively via standard HTTP requests at the start of check loops.

### 2. Storefront Metadata API
- **File:** [fetch-andre.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/fetchers/fetch-andre.js)
- **Endpoint:** `https://shopping-api.protected.paylogic.com/storefront?sale=https://shopping-api.protected.paylogic.com/sales/{eventId}`
- **Method:** `GET`
- **Headers:**
  ```json
  {
    "Authorization": "Bearer {jwt_token}"
  }
  ```
- **Requirements & Credentials:** Authorized using the Bearer JWT token resolved during the Sales API phase.

### 3. Seating Availability API
- **File:** [fetch-andre.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/fetchers/fetch-andre.js)
- **Endpoint:** `https://shopping-api.protected.paylogic.com/storefront/seating?sale=https://shopping-api.protected.paylogic.com/sales/{eventId}&cache_allowed=true`
- **Method:** `GET`
- **Headers:** Same as above (`Authorization: Bearer {jwt_token}`)
- **Requirements & Credentials:** Shares Bearer JWT auth.

---

## 🇮🇹 Ticketmaster Italy (IT)

### 1. Seating & Availability APIs (Standard TM IT)
- **File:** [fetch-it.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/fetchers/fetch-it.js)
- **Endpoints:**
  - Best Seats API: `https://www.ticketmaster.it/biglietti-web/event-schedules/{eventId}/best-seats/it-IT/{channel}`
  - Seating Map API: `https://www.ticketmaster.it/biglietti-web/event-schedules/{eventId}/map/it-IT/{channel}`
  - Map Status: `https://www.ticketmaster.it/biglietti-web/event-schedules/{eventId}/map/status/it-IT/{channel}`
- **Method:** `GET`
- **Headers:**
  ```json
  {
    "Cookie": "TM_IT_COOKIE"
  }
  ```
- **Requirements & Credentials:**
  - **Type:** Static / Manual.
  - **Source:** Loaded from `process.env.TM_IT_COOKIE` in `.env`.
  - **Harvester:** None.
  - **Token Requirements:** None.

### 2. Seating Map & Availability (Shop TM IT)
- **File:** [fetch-it-shop.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/fetchers/fetch-it-shop.js)
- **Endpoint:** `https://shop.ticketmaster.it/mapHandler.json`
- **Method:** `POST`
- **Payload:** `cmd=load...` / `cmd=view...`
- **Headers:**
  ```json
  {
    "Cookie": "Cookies supplied from Harvester"
  }
  ```
- **Requirements & Credentials:**
  - **Type:** Dynamic / Automated (Harvester-backed).
  - **Source:** Managed by [itShopCookieProvider.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/utils/itShopCookieProvider.js).
  - **Harvester:** `shop-harvester.js` runs a Puppeteer script mapping shop sessions, writing active cookies dynamically to `backend/shop-it-cookies/` directories.
  - **Token Requirements:** None.

---

## 🔄 Fansale IT (Resale)

### 1. Seating Availability API
- **File:** [fetch-fansale.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/fetchers/fetch-fansale.js)
- **Endpoint:** `/json/offers/{eventId}` (Relative to current fansale page origin)
- **Method:** `GET` (Executed inside Puppeteer context using `fetch` to pass same-origin checks)
- **Requirements & Credentials:**
  - **Type:** Dynamic / Harvester-backed.
  - **Source:** Managed by [fansaleCookieProvider.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/utils/fansaleCookieProvider.js).
  - **Harvester:** Uses a background browser daemon (`fansale-harvester.js` / Puppeteer) to resolve Akamai sessions and write them to `fansale-cookies.json`.
  - **Same-Origin Execution:** Static HTTP calls are blocked; the scraper instead loads a browser page, navigates to the event, and uses `page.evaluate()` to call the JSON api via browser-native `fetch()`. This binds cookie states and Akamai telemetry sensors automatically.

---

## 🛠️ Utility Services

### 1. Price Map Fetcher
- **File:** [priceMapFetcher.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/services/priceMapFetcher.js)
- **Endpoint Template:** `https://www.ticketmaster.{domain}/event/{eventId}`
- **Method:** `GET`
- **Requirements & Credentials:** Requires the active region's cookie (`TM_{REGION}_COOKIE`) to load event pages bypass-queues. Scrapes `<script id="__NEXT_DATA__">` tags.

### 2. Event Metadata Fetcher
- **File:** [fetchEventMetadata.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/utils/fetchEventMetadata.js)
- **Endpoints:**
  - General: Scrapes `eventUrl` (GET)
  - France (FR) API: `https://www.ticketmaster.fr/api/manifestations/idmanif/{eventId}` (GET)
  - Andre Rieu (Paylogic): Sales & Storefront APIs (GET).
- **Requirements & Credentials:** Utilizes active cookies based on the URL's domain.

### 3. FX Exchange Rates Service
- **File:** [fxService.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/services/fxService.js)
- **Endpoint:** `https://api.frankfurter.dev/v1/latest`
- **Method:** `GET`
- **Requirements & Credentials:** Statically calls the open Frankfurter API. No cookies, signatures, or tokens required. Incorporates in-memory 24-hour cache.

### 4. Telegram Notifications
- **File:** [sendTelegramMessage.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/services/sendTelegramMessage.js)
- **Endpoint Template:** `https://api.telegram.org/bot{token}/sendMessage`
- **Method:** `POST`
- **Requirements & Credentials:** Requires a static Telegram Bot token (`TELEGRAM_BOT_TOKEN`) and Chat ID (`TELEGRAM_CHAT_ID`) specified in `.env`.
