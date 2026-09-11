# API ENDPOINTS MAP

This document maps all external and region-specific API endpoints queried by the Ticket Availability Checker codebase. It lists each component, responsible files, HTTP methods, headers, payload structures, credentials/token requirements, and harvesting mechanisms.

---

## 🗂️ Quick Reference Summary

| Region / Provider | Service Type | Endpoint Template | File | Method |
| :--- | :--- | :--- | :--- | :--- |
| **UK** (United Kingdom) | Availability | `/api/quickpicks/{eventId}/list` | [fetch-uk.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/primary/fetchers/fetch-uk.js) | `GET` |
| **UK** (United Kingdom) | Manifest | `/sdk/static/manifest/v1/{eventId}` | [fetchUKManifestSections.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/primary/manifests/fetchUKManifestSections.js) | `GET` |
| **FR** (France) | Séance | `/api/liste-seance/manifestation/idmanif/{eventId}/idtier/{partnerId}` | [fetch-fr.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/primary/fetchers/fetch-fr.js) | `GET` |
| **FR** (France) | Pricing Grid | `/api/grille-tarifaire/ism/{seanceId}/{partnerId}` | [fetch-fr.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/primary/fetchers/fetch-fr.js) | `POST` |
| **FR** (France) | Seating Map | `/api/ism/donnee-plan-interactif/...` | [fetch-fr.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/primary/fetchers/fetch-fr.js) | `POST` |
| **FR** (France) | Resale Lot | `/api/seance/lotbilletrevente/...` | [fetch-fr.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/primary/fetchers/fetch-fr.js) | `POST` |
| **EU Map** (DE, ES, NL, BE, etc.) | Availability | `/api/v2/TM_{REGION}/availability/{eventId}` | [runQueryGroup.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/primary/services/runQueryGroup.js) | `GET` |
| **EU Map** (DE, ES, NL, BE, etc.) | Manifest | `/api/v2/TM_{REGION}/manifest/{eventId}` | [fetchSEManifestSections.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/primary/manifests/fetchSEManifestSections.js) | `GET` |
| **MX** (Mexico) | Availability | `/api/quickpicks/{eventId}/list` | [fetch-mx.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/primary/fetchers/fetch-mx.js) | `GET` |
| **MX** (Mexico) | Manifest | `/sdk/static/manifest/v1/{eventId}` | [fetchMXManifestSections.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/primary/manifests/fetchMXManifestSections.js) | `GET` |
| **FIFA** (Resale) | Metadata Page | `/secure/selection/event/seat/performance/{perfId}` | [fetch-fifa.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/primary/fetchers/fetch-fifa.js) | `GET` |
| **FIFA** (Resale) | Availability | `/tnwr/v1/secure/seatmap/availability` | [fetch-fifa.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/primary/fetchers/fetch-fifa.js) | `GET` |
| **HU** (Hungary - Funcode) | Availability | `/events/{eventId}/seating-plan/availability` | [fetch-hu.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/primary/fetchers/fetch-hu.js) | `GET` |
| **IT** (TicketOne) | SeatMap/Details | `/seatmap/api/public/seatmap/ev-{eventId}` | [fetch-ticketone.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/primary/fetchers/fetch-ticketone.js) | `GET` |
| **IT** (TicketOne) | Seat Availability | `/seatmap/api/public/availability/ev-{eventId}` | [fetch-ticketone.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/primary/fetchers/fetch-ticketone.js) | `GET` |
| **ANDRE** (Andre Rieu Paylogic) | Sales / Storefront | `/sales/{eventId}` & `/storefront` | [fetch-andre.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/primary/fetchers/fetch-andre.js) | `GET` |
| **IT** (Ticketmaster Italy) | Availability/Map | `/biglietti-web/event-schedules/{eventId}/map` | [fetch-it.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/primary/fetchers/fetch-it.js) | `GET` |
| **IT Shop** (Shop TM Italy) | Seat Availability | `/mapHandler.json` | [fetch-it-shop.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/primary/fetchers/fetch-it-shop.js) | `POST` |
| **FANSALE** (Fansale IT) | Availability | `/json/offers/{eventId}` | [fetch-fansale.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/primary/fetchers/fetch-fansale.js) | `GET` |
| **VIAGOGO** (Secondary) | Event Search | `/secure/search?q={query}` | [viagogoSearch.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/secondary/search/viagogoSearch.js) | `GET` |
| **VIAGOGO** (Secondary) | Availability | `{eventUrl}?quantity={qty}` | [fetchViagogoAvailability.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/secondary/fetch/fetchViagogoAvailability.js) | `GET` |
| **STUBHUB** (Secondary) | Event Search | `/bfx/api/search/catalog/v2/events` | [stubhubSearch.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/secondary/search/stubhubSearch.js) | `GET` |
| **STUBHUB** (Secondary) | Inventory API | `/bfx/api/search/inventory/v2/listings` | [fetchStubhubAvailability.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/secondary/fetch/fetchStubhubAvailability.js) | `GET` |
| **TIXSTOCK** (Secondary) | Inventory Feed | `/v1/tickets/feed?event_id={eventId}` | [fetchTixstockAvailability.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/secondary/fetch/fetchTixstockAvailability.js) | `GET` |
| **FX** (Exchange rates) | Frankfurter API | `https://api.frankfurter.dev/v1/latest` | [fxService.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/shared/fxService.js) | `GET` |
| **Telegram** | Notifications | `https://api.telegram.org/bot{token}/sendMessage` | [sendTelegramMessage.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/primary/services/sendTelegramMessage.js) | `POST` |

---

## 🇬🇧 Ticketmaster UK

### 1. Seating Availability API
- **File:** [fetch-uk.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/primary/fetchers/fetch-uk.js)
- **Endpoint:** `https://www.ticketmaster.co.uk/api/quickpicks/{eventId}/list`
- **Method:** `GET`
- **Headers:** Includes User-Agent and `TM_UK_COOKIE` loaded from `.env`.

### 2. Seating Manifest API
- **File:** [fetchUKManifestSections.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/primary/manifests/fetchUKManifestSections.js)
- **Endpoint:** `https://pubapi.ticketmaster.co.uk/sdk/static/manifest/v1/{eventId}`
- **Method:** `GET`

---

## 🇫🇷 Ticketmaster France (FR)

### 1. Séance / Performance details API
- **File:** [fetch-fr.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/primary/fetchers/fetch-fr.js)
- **Endpoints:**
  - Standard Manifestation URL: `https://www.ticketmaster.fr/api/liste-seance/manifestation/idmanif/{eventId}/idtier/{partnerId}?codLang=FR&codmodco=WEB`
  - Pack Event URL: `https://www.ticketmaster.fr/api/grille-tarifaire/pack/idpack/{eventId}/{partnerId}?codLang=FR&codCoMod=WEB`
- **Method:** `GET`
- **Requirements & Credentials:** Dynamic / Automated via `fr-harvester.js` updating `fr-cookies.json`.

### 2. Pricing Grid API & Seating Plan
- **File:** [fetch-fr.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/primary/fetchers/fetch-fr.js)
- **Endpoints:**
  - `https://www.ticketmaster.fr/api/grille-tarifaire/ism/{seanceId}/{partnerId}` (`POST`)
  - `https://www.ticketmaster.fr/api/ism/donnee-plan-interactif/{seanceId}/{partnerId}/{eventId}/WEB` (`POST`)

---

## 🇪🇺 European Map-Based Regions (DE, ES, NL, BE, SE, CH, PL)

### 1. Seating Availability API
- **File:** [runQueryGroup.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/primary/services/runQueryGroup.js)
- **Endpoint Template:** `https://availability.ticketmaster.{domain}/api/v2/TM_{REGION}/availability/{eventId}?subChannelId=1`
- **Method:** `GET`
- **Requirements & Credentials:** Static `TM_{REGION}_COOKIE` from `.env`.

### 2. Seating Manifest API
- **Files:** `fetchDEManifestSections.js`, `fetchESManifestSections.js`, etc. in `backend/src/primary/manifests/`
- **Endpoint Template:** `https://availability.ticketmaster.{domain}/api/v2/TM_{REGION}/manifest/{eventId}`

---

## 🇲🇽 Ticketmaster Mexico (MX)

### 1. Seating Availability API & Manifest API
- **Files:** [fetch-mx.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/primary/fetchers/fetch-mx.js) & [fetchMXManifestSections.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/primary/manifests/fetchMXManifestSections.js)
- **Endpoints:**
  - `https://www.ticketmaster.com.mx/api/quickpicks/{eventId}/list` (`GET`)
  - `https://pubapi.ticketmaster.com.mx/sdk/static/manifest/v1/{eventId}` (`GET`)

---

## ⚽ FIFA World Cup 2026 (Resale & Shop)

### 1. Metadata Page & Availability APIs
- **Files:** [fetch-fifa.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/primary/fetchers/fetch-fifa.js) & [fetch-fifa-shop.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/primary/fetchers/fetch-fifa-shop.js)
- **Endpoints:**
  - `https://fwc26-resale-usd.tickets.fifa.com/secure/selection/event/seat/performance/{eventId}/lang/en` (`GET`)
  - `https://fwc26-resale-usd.tickets.fifa.com/tnwr/v1/secure/seatmap/availability` (`GET`)
- **Requirements & Credentials:** Dynamic cookies harvested via `fifa-harvester.js` and `fifa-shop-harvester.js`.

---

## 🇭🇺 Funcode Hungary (HU)

### 1. Seating Availability API
- **File:** [fetch-hu.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/primary/fetchers/fetch-hu.js)
- **Endpoint:** `https://ln.funcode.hu/events/{eventId}/seating-plan/availability?force_refresh=0` (`GET`)
- **Credentials:** Managed dynamically by [huCookieProvider.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/primary/utils/huCookieProvider.js).

---

## 🇮🇹 TicketOne Italy (Eventim)

### 1. Seatmap & Availability APIs
- **File:** [fetch-ticketone.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/primary/fetchers/fetch-ticketone.js)
- **Endpoints:**
  - `/seatmap/api/public/seatmap/ev-{eventId}` (`GET`)
  - `/seatmap/api/public/availability/ev-{eventId}` (`GET`)
- **Credentials:** Dynamic token and signature management via [ticketoneTokenProvider.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/primary/utils/ticketoneTokenProvider.js) and `ticketone-harvester.js`.

---

## 🎻 Andre Rieu (Paylogic)

### 1. Sales & Storefront & Seating APIs
- **File:** [fetch-andre.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/primary/fetchers/fetch-andre.js)
- **Endpoints:**
  - `https://shopping-api.protected.paylogic.com/sales/{eventId}` (`GET`)
  - `https://shopping-api.protected.paylogic.com/storefront?sale=...` (`GET` with Bearer JWT)
  - `https://shopping-api.protected.paylogic.com/storefront/seating?sale=...` (`GET` with Bearer JWT)

---

## 🇮🇹 Ticketmaster Italy & Shop IT

### 1. Availability APIs
- **Files:** [fetch-it.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/primary/fetchers/fetch-it.js) & [fetch-it-shop.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/primary/fetchers/fetch-it-shop.js)
- **Endpoints:**
  - TM IT: `/biglietti-web/event-schedules/{eventId}/best-seats/it-IT/{channel}` (`GET`)
  - Shop IT: `https://shop.ticketmaster.it/mapHandler.json` (`POST`) with cookies managed by [itShopCookieProvider.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/primary/utils/itShopCookieProvider.js) and `shop-it-harvester.js`.

---

## 🔄 Fansale IT (Resale)

### 1. Availability API
- **File:** [fetch-fansale.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/primary/fetchers/fetch-fansale.js)
- **Endpoint:** `/json/offers/{eventId}` (`GET` via Puppeteer browser `page.evaluate()` fetch context).

---

## 🟢 Viagogo (Secondary Market)

### 1. Event Search API
- **File:** [viagogoSearch.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/secondary/search/viagogoSearch.js)
- **Endpoint:** `https://www.viagogo.com/secure/search?q={query}&gridPos=1&pageIndex=1`
- **Method:** `GET`
- **Headers:** Browser headers with `searchResultCookie` loaded from `SecondaryCookies.env`.
- **Response:** JSON containing `items` with event title, event ID (`E-{id}`), date, and `countryName` (saved to DB as `eventCountry`).

### 2. Availability Scraper API
- **File:** [fetchViagogoAvailability.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/secondary/fetch/fetchViagogoAvailability.js)
- **Endpoint:** `{eventUrl}?quantity={quantity}`
- **Method:** `GET`
- **Headers:** Browser headers with `searchResultCookie`.
- **Response:** HTML containing `<script id="index-data" type="application/json">` JSON payload. Extracted listings contain `rawPrice` (per-ticket whole units) and `buyerCurrencyCode`. Per-ticket price is converted to EUR cents via `fxService.js` and multiplied by requested `quantity` to return total group price in EUR cents.

### 3. Section Manifest API
- **File:** [fetchViagogoManifestSections.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/secondary/manifest/fetchViagogoManifestSections.js)
- **Endpoint:** Scrapes section items from Viagogo event page index-data scripts and classifies them using `classifyManifestSection.js`.

---

## 🔵 StubHub (Secondary Market)

### 1. Event Search API
- **File:** [stubhubSearch.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/secondary/search/stubhubSearch.js)
- **Endpoint:** `https://www.stubhub.ie/bfx/api/search/catalog/v2/events?q={query}&start=0&rows=20`
- **Method:** `GET`
- **Headers:** Browser headers + Hawk Authorization header generated dynamically by `stubhubCookieStore.js`.
- **Response:** JSON list of events containing `eventId`, `title`, `eventDateLocal`, and venue country (saved to DB as `eventCountry`).

### 2. Inventory Availability API
- **File:** [fetchStubhubAvailability.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/secondary/fetch/fetchStubhubAvailability.js)
- **Endpoint:** `https://www.stubhub.ie/bfx/api/search/inventory/v2/listings?eventId={eventId}&priceType=bundledPrice&rows=100`
- **Method:** `GET`
- **Headers:** Browser headers + Hawk Authorization header + session cookies managed by `stubhubCookieStore.js`.
- **Response:** JSON containing `listing` items with `price.amount` (per-ticket bundled price in EUR) and `splitVector`. Per-ticket price is multiplied by `minSeats` to return total group price in EUR cents. Also evaluates `sectionStats` for section-level minimum prices.

### 3. Section Manifest API
- **File:** [fetchStubhubManifestSections.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/secondary/manifest/fetchStubhubManifestSections.js)
- **Endpoint:** Queries StubHub inventory API `sectionStats` to retrieve section names and classifies them using `classifyManifestSection.js`.

---

## 🟣 Gigsberg (Secondary Market)

### 1. Keyword Event Search API
- **File:** [gigsbergSearch.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/secondary/search/gigsbergSearch.js)
- **Endpoint:** `https://server.gigsberg.com/searchbar?keyword={query}` (`GET`) & RSC category page `https://www.gigsberg.com{categoryPath}?_rsc=1p5pl` (`GET`).
- **Response:** Extracts event rows and URLs with `show-{id}`.

### 2. General Search API (Country → City → Events)
- **File:** [gigsbergGeneralSearch.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/secondary/generalSearch/gigsbergGeneralSearch.js)
- **Endpoints:**
  - `GET https://server.gigsberg.com/countries?pageNumber=1&pageSize=99999`
  - `GET https://server.gigsberg.com/cities?countryId={id}&pageSize=99999&pageNumber=1`
  - `GET https://server.gigsberg.com/events/search?countryId=X&cityId=Y&fromDate=...&toDate=...&pageNumber=1&pageSize=32`
- **Headers:** `x-website-domain: www.gigsberg.com`, browser headers.

### 3. Inventory Availability API
- **File:** [fetchGigsbergAvailability.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/secondary/fetch/fetchGigsbergAvailability.js)
- **Endpoint:** `POST https://server.gigsberg.com/listings/external-search`
- **Headers:** Browser headers + `Cookie: gigsbergEventsCookie` from `SecondaryCookies.env`.
- **Payload:** `{"event_id": eventId, "page": 1, "per_page": 500, "currency_code": "EUR", "number_of_tickets": minSeats}`
- **Response:** JSON containing `listings.items`. Each item contains `proceeds` (base seller price), `price` (all-inclusive per-ticket buyer checkout price including `buyer_fee`, `seller_fee`, `handling_fee`), `quantity`, and `quantity_options`. Per-ticket price (`item.price`) is multiplied by `minSeats` to return total group price in EUR cents matching the final checkout charge. Uses `per_page: 500` to fetch complete stadium inventories in 1-2 calls without truncation.

### 4. Section Manifest API
- **File:** [fetchGigsbergManifestSections.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/secondary/manifest/fetchGigsbergManifestSections.js)
- **Endpoint:** Scrapes Gigsberg event page HTML to extract `seatingPlanCategories` and classifies them using `classifyManifestSection.js`.

---

## 🟡 TixStock (Secondary Market)

### 1. Event Search API (via Algolia Public Search API)
- **Files:** [tixstockSearch.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/secondary/search/tixstockSearch.js) & [tixstockGeneralSearch.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/secondary/generalSearch/tixstockGeneralSearch.js)
- **Endpoint:** `https://f7og3i0bkj-dsn.algolia.net/1/indexes/*/queries` (`POST`)
- **Headers:** Algolia App ID (`F7OG3I0BKJ`) and API key (`d30249901497557fd15833ffb79a02a6`).
- **Response:** Hits array with event ID (`01k...`), name, venue, datetime, and country.

### 2. Inventory Availability Feed API
- **File:** [fetchTixstockAvailability.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/secondary/fetch/fetchTixstockAvailability.js)
- **Endpoint:** `https://pf.tixstock.com/v1/tickets/feed?event_id={eventId}&min_quantity=1&per_page=100&page=1&sort_order=asc&order_by=price&lighter_response=true&target_currency=EUR` (`GET`)
- **Headers:** `Authorization: Bearer 192e09f27640f0e79b195e871f`, `Origin: https://my.tixstock.com`, `Referer: https://my.tixstock.com/`.
- **Response:** JSON list containing ticket items with `proceed_price.amount` (base seller price in EUR). Multiplied by `1.03` (standard 3% B2B buyer fee / commission on tx-trade) and effective purchase quantity to return total group price in EUR cents matching the checkout charge. Evaluates TixStock split rules (`split_type`: `"No Preferences"`, `"All Together"`, `"Avoid Leaving One Ticket"`, `"Sell In Multiples"`). If the ticket can be bought in the exact requested `minSeats` quantity (e.g. single ticket), `foundQuantity` is set to `null` to avoid unnecessary bundle badges in the UI. If the seller forces a bundle (e.g. `"All Together"`), `foundQuantity` reflects the required bundle quantity. Supports composite category + section matching and tier filtering.

### 3. Section Manifest API
- **File:** [fetchTixstockManifestSections.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/secondary/manifest/fetchTixstockManifestSections.js)
- **Endpoint:** Extracts categories and sections from Feed API meta (`category_section_stats`) and parses SVG vector maps with normalized whitespace.

---

## 🛠️ Utility Services

### 1. Price Map Fetcher
- **File:** [priceMapFetcher.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/primary/services/priceMapFetcher.js)
- **Endpoint:** `https://www.ticketmaster.{domain}/event/{eventId}` (`GET`). Parses `<script id="__NEXT_DATA__">`.

### 2. Event Metadata Fetcher
- **File:** [fetchEventMetadata.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/primary/utils/fetchEventMetadata.js)
- **Endpoints:** Scrapes `eventUrl` or calls FR/Paylogic metadata APIs.

### 3. FX Exchange Rates Service
- **File:** [fxService.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/shared/fxService.js)
- **Endpoint:** `https://api.frankfurter.dev/v1/latest` (`GET`). In-memory 24-hour cache. Shared across Primary and Secondary modules.

### 4. Telegram Notifications
- **File:** [sendTelegramMessage.js](file:///Users/isacancabuk/ticketmasteruk/backend/src/primary/services/sendTelegramMessage.js)
- **Endpoint:** `https://api.telegram.org/bot{token}/sendMessage` (`POST`).
