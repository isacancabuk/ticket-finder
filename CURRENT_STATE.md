# CURRENT STATE

This document outlines the partially implemented, fully implemented, and rough edges of the current Ticket Availability Checker system.

> [!NOTE]
> For a detailed catalog of external API endpoints and URL patterns mapped by region/scraped site, refer to the [API Endpoints Map](file:///Users/isacancabuk/ticketmasteruk/API_ENDPOINTS.md) document.

---

### Working Features (Implemented Today)

- **Modular Primary / Secondary / Shared Architecture:**
  - **Frontend:** Structured into `frontend/src/Primary/` (Primary UI), `frontend/src/Secondary/` (Secondary UI), and `frontend/src/Shared/` (shared controls & styling).
  - **Backend:** Structured into `backend/src/primary/` (Primary scrapers & services), `backend/src/secondary/` (Secondary fetchers & schedulers), `backend/src/shared/` (FX & manifest utilities), `backend/src/routes/`, and `backend/src/middleware/`.
- **Page Navigation Toggle (`PageNavToggle`):** Interactive switcher mounted in layouts under theme controls, allowing seamless toggling between Primary (`/`) and Secondary (`/secondary`) dashboards.
- **Secondary Market Integration (Viagogo & StubHub):**
  - **Single Card, Multi-Site Model:** Submitting URLs for an existing `orderNo` updates the single card record, storing Viagogo (`eventUrl`, `section`) and StubHub (`stubhubEventUrl`, `stubhubSection`) data side-by-side.
  - **Event Search & Country Extraction:** Real-time event search (`viagogoSearch.js`, `stubhubSearch.js`) extracts event details and `eventCountry` (e.g. "Switzerland", "Poland", "Türkiye") from search JSON data, saving `eventCountry` to DB records.
  - **Total Group Price Calculations:** Both Viagogo and StubHub fetchers calculate `totalPrice = perTicketPrice × quantity` in EUR cents, ensuring `foundPrice` and `maxPrice` evaluations accurately reflect total group costs.
  - **Best Price Selection (`computeBestPrice`):** Evaluates all active site prices for a query, setting `foundPrice` to the minimum price and recording `bestSite`.
  - **Independent Schedulers:** Schedulers for Viagogo and StubHub tick independently (15s intervals) without blocking each other.
- **Secondary Dashboard & Filter Bar:**
  - **Secondary Cards (`SecondaryCard.jsx`):** Renders query status, `eventCountry` flag icons (`flag-icons`), Viagogo/StubHub per-site prices, best site highlight, profit/loss, and priority dot selector.
  - **Faceted Secondary Filter Bar (`SecondaryFilterBar.jsx`):** Supports Order No / Event Name search, Date sort, Profit sort, Country filter (`eventCountry`), Sales site filter (`salesSite`), Ticket count range filter (`placesCount`), and Status filters. Excludes stopped/purchased items from filter counts while keeping filters selectable when 0.
- **Interactive 3-Level CLI Launcher (`start.js`):**
  - Prompt menu for starting `npm run dev`: Category (Tüm Sistem / Primary / Secondary) → Type (Scheduler / Harvester) → Mode selection with `↩️ Geri` navigation at every level.
- **Primary Query Creation & Editing:** Creation grid forms in header UI. `section`, `maxPrice`, `description`, `gogoPrice`, `tixPrice`, and `priority` constraints are fully optional.
- **Section Picker Helper:** Section Picker fetches manifests and provides a dropdown to select sections with real-time text query filtering and intelligent section classification via `classifyManifestSection.js`.
- **Broad Availability & Multi-Section Mode:** Broad Mode scans all sections when omitted. EU map-based domains evaluate multi-section queries in a single API call via `evaluateAvailability.js`.
- **Multi-Domain Primary Scrapes:** Scraping for European Ticketmaster domains (DE, ES, NL, BE, SE, CH, PL), UK, MX, FIFA, FIFA Shop, Funcode (HU), TicketOne, Andre Rieu, Ticketmaster IT, Shop IT, Stade de France, and Fansale IT.
- **Priority-Weighted Scheduling (Primary):** Quadratic priority scoring formula: `score = seconds × (1 + priority²)`. Priority 10 queries accumulate score ~3.9× faster than priority 5. Anti-starvation is guaranteed.
- **Query Grouping (EU & FR & Paylogic & FIFA):** EU map-based queries grouped by `eventId + domain` (`runQueryGroup.js`), FR queries grouped by `eventId + seanceId` (30s TTL cache), Paylogic grouped by `eventId`, FIFA grouped by `eventId`.
- **Inline Priority Editing:** Priority editable directly on cards via a 10-dot color-coded selector (grey 1-3, blue 4-6, amber 7-8, emerald 9-10).
- **Minimum Seat Logic (`minSeats`):** `minSeats` enforces consecutive (adjacent) seat requirements via sliding window algorithms. See [FETCHER_CONTRACT.md](file:///Users/isacancabuk/ticketmasteruk/FETCHER_CONTRACT.md).
- **Profit/Loss & Section-Change Notifications (Telegram):** Turkish-localized Telegram notifications calculating profit/loss from `salePrice`, displaying found section, per-ticket breakdown when minSeats > 1, GOGO/Tix benchmarks, description notes, and `placesCount`. Automatically triggers when availability transitions from false to true (`BECAME_AVAILABLE`) OR when already available and new/different sections outside the previously found section list appear (`NEW_SECTIONS_FOUND`).
- **Dark Mode Support (Theme System):** Dynamic dark/light theme integration via React Context (`ThemeContext.jsx`), synced with OS preferences and cached in `localStorage`.
- **Automated Cookie Harvesting:** Dynamic Puppeteer background harvesters (`fr-harvester.js`, `fifa-harvester.js`, `fifa-shop-harvester.js`, `stdefrance-harvester.js`, `ticketone-harvester.js`, `shop-it-harvester.js`) with isolated browser profiles and keep-alive reloads. Session managers (`huCookieProvider.js`, `ticketoneTokenProvider.js`, `itShopCookieProvider.js`, `stubhubCookieStore.js`) refresh cookies/tokens.
- **Stadium-Wide Ticket Counting (`placesCount`):** Aggregates available seat counts across active primary domains and secondary listings.
- **Seating Trend Log Charts:** Log details modals have a dedicated "BKP/Bilet Trendi" tab rendering an interactive CSS vertical bar sparkline availability chart aggregated directly in PostgreSQL (`/queries/:id/trend`).

---

### Current Query Definitions (Fields)

#### Primary Query (`Query`):
- `url`: TM or provider URL.
- `site`: Provider identifier (`TICKETMASTER`, `TICKETONE`, `FUNCODE`, `ANDRE`).
- `domain`: `DE`, `ES`, `UK`, `FR`, etc.
- `section`: Target section text (Nullable).
- `minSeats`: Desired consecutive seats count.
- `maxPrice`: Ceiling price in native currency (Nullable).
- `salePrice`: Intended downstream resale price.
- `salePriceCurrency`: Currency of salePrice (EUR, GBP, USD, etc.).
- `salesSite`: Target resale marketplace.
- `gogoPrice`: GOGO reference price in cents (EUR).
- `tixPrice`: Tix reference price in cents (EUR).
- `orderNo`: Operational identifier text.
- `description`: Notes field.
- `priority`: Integer (0-10, default 5).
- `placesCount`: Absolute available ticket count snapshot.

#### Secondary Query (`SecondaryQuery`):
- `orderNo`: Primary matching identifier.
- `eventName`: Event title.
- `eventDate`: Event start date string.
- `eventCountry`: Country of event (e.g. "Switzerland", "Poland", "Türkiye") used for flag display and filtering.
- `salesSite`: Resale site target.
- `minSeats`: Required ticket quantity.
- `maxPrice`: Maximum acceptable total group price in EUR cents.
- `salePrice`: Target selling price in EUR cents.
- `salePriceCurrency`: Currency of salePrice (defaults to EUR).
- `eventUrl`: Viagogo event URL.
- `section`: Viagogo section.
- `stubhubEventUrl`: StubHub event URL.
- `stubhubSection`: StubHub section.
- `foundPrice`: Minimum total group price across all checked secondary sites in EUR cents.
- `bestSite`: Site name offering the best price (`viagogo`, `stubhub`).
- `viagogoPrice`: Viagogo total group price in EUR cents.
- `viagogoCurrency`: Viagogo buyer currency.
- `stubhubPrice`: StubHub total group price in EUR cents.
- `stubhubCurrency`: StubHub buyer currency.
- `status`: Query status (`FINDING`, `FOUND`, `STOPPED`, `PURCHASED`, `ERROR`).
- `placesCount`: Available listings count.
- `totalPlacesCount`: Total listings/tickets count.
- `priority`: Integer (0-10, default 5).

---

### Current UI Behavior

- **Navigation & Layout:** `PageNavToggle` seamlessly switches between Primary dashboard (`/`) and Secondary dashboard (`/secondary`).
- **Primary Dashboard:** Card grid filtering by status, platform, country, ticket count ranges (`0`, `1-50`, `50-100`, `100-500`, `500+`), Order No search, inline priority dot selector, log modal with seating trend sparklines.
- **Secondary Dashboard:** Card grid displaying event title, date, `eventCountry` flag icons, Viagogo/StubHub per-site prices, best site highlight, profit/loss pills, inline priority dot selector, and tailored filter bar (Order No/Event Name search, Date sort, Profit sort, Country filter, Sales Site filter, Ticket Count range filter, Status filters).

---

### Current Pricing & Domain Integrations

- Primary `foundPrice` matches are resolved locally in native domain currencies (DE → EUR, UK → GBP, HU → HUF, etc.).
- Secondary `foundPrice`, `viagogoPrice`, and `stubhubPrice` match calculations convert per-ticket prices to **total group prices** (`perTicketPrice × quantity`) in EUR cents.
- `maxPrice` and `salePrice` evaluations operate on total group cost.
- Exchange rates pulled dynamically via `fxService.js` (Frankfurter API, 24h cache).
- `enrichQueryResponse.js` enriches primary queries with `profitLoss` and `profitLossCurrency` before frontend output.

---

### Current Rough Edges / Known Limitations

- **Manual Cookie Refresh for Static TM Cookies:** Standard EU map domains rely on static `.env` cookies (`TM_DE_COOKIE`, etc.) which require manual refresh when expired. Harvester-backed domains (FR, FIFA, TicketOne, Shop IT, StubHub) maintain dynamic automated refresh loops.
