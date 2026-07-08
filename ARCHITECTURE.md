# ARCHITECTURE

This document describes the high-level architecture and data flow of the Ticket Availability Checker.

> [!NOTE]
> For a detailed catalog of external API endpoints and URL patterns mapped by region/scraped site, refer to the [API Endpoints Map](file:///Users/isacancabuk/ticketmasteruk/API_ENDPOINTS.md) document.

## Frontend / Backend Flow (Data Flow)

1. **Frontend State:** React acts primarily as a view layer rendering data fetched by `react-router-dom` loaders. There is no complex global state wrapper. State transitions happen via form posts hitting `App.jsx` actions.
2. **API Communication:** `frontend/src/api.js` encapsulates `fetch` requests, communicating with the backend's REST endpoints (`query.routes.js`).
3. **Backend:** Express unpacks the request, calls the DB (Prisma), and returns `JSON` which triggers a revalidation/re-render on the frontend.

## Query Lifecycle

A `Query` represents a user's intent to watch a specific event for matching tickets.

1. **Creation:** User pastes a Ticketmaster URL + optional section + optional price constraints. 
   - Initial status is `FINDING`. Total statuses: `FINDING`, `FOUND`, `STOPPED`, `PURCHASED`, `ERROR`.
   - The backend uses `parseTicketmasterUrl.js` to parse the domain, event ID, and the explicit `site` value (supporting `TICKETMASTER`, `TICKETONE`, `FUNCODE`, and `ANDRE`). It also accepts an optional `salesSite` target, which is saved to the DB.
2. **Checking Loop:** The `Query` waits in the Prisma DB. The `startScheduler` interval picks it up via `getNextQueryToRun`. It calls `runQuery()`.
3. **Check Evaluated:** Status updates to `FINDING` to mark activity, the scraper runs, and the result determines the final status:
   - Match found inside `maxPrice` (or no `maxPrice` limit): `FOUND`, `isAvailable=true`, `priceExceeded=false`.
   - Match found but over `maxPrice`: `FINDING`, `isAvailable=true`, `priceExceeded=true` (Frontend maps this to `PRICE_EXCEEDED`).
   - Nothing found: `FINDING`, `isAvailable=false`.
   - Scraping failed: `ERROR`. **Important:** During an error, `runQuery.js` retains the *previous* `isAvailable`, `foundPrice`, and `foundSection` values to prevent flip-flopping state and duplicate notifications on temporary bans.
4. **Log Results:** Output is appended to the `CheckResult` relational table.

## The Pricing Concepts

It is critical to distinguish between the different price variables in the system:

- **Found Ticket Price (`foundPrice`):** The actual dynamic cost of the ticket extracted from the Ticketmaster API response. Its currency is implicitly derived from the domain (e.g., DE = EUR, ES = EUR, UK = GBP).
- **Max Price (`maxPrice`):** Optional user constraint used by the scraper. If the `foundPrice` is higher than `maxPrice`, the system treats the ticket as "exceeded". This value is always evaluated in the domain's native currency.
- **Sale Price (`salePrice`):** Conceptually a business decision field inputted by the user. It represents the intended downstream resale value of the ticket.
- **Sale Price Currency (`salePriceCurrency`):** Explicitly stores the currency of the intended resale (e.g., EUR, GBP, USD). This may differ from the ticket's found native currency.
- **GOGO Price (`gogoPrice`):** Optional reference price in cents (EUR) for the GOGO reseller marketplace. Used as a benchmark in cards, modals, and notifications.
- **Tix Price (`tixPrice`):** Optional reference price in cents (EUR) for the Tix reseller marketplace. Used as a benchmark in cards, modals, and notifications.
- **Profit/Loss:** A purely derived calculation performed right before UI render or Telegram message sending. It is not stored natively in the database. If currencies match, it's `salePrice - foundPrice`. If they differ, the backend fetches FX rates.

## Scheduler Behavior

- Runs centrally inside `src/scheduler/startScheduler.js` and can be initialized via an interactive CLI selection process (`start.js`) allowing developers to choose which scraper/scheduler instance to run to prevent log clutter.
- An asynchronous `setInterval` ticks sequentially. It avoids overlaps with an `isRunning` lock.
- **Priority-weighted Selection:** Uses `getNextQueryToRun.js` with quadratic priority scoring: `score = secondsSinceLastCheck × (1 + priority²)`. Priority 10 queries accumulate score ~3.9× faster than priority 5, ensuring dramatically more frequent checks. A candidate pool of 50 queries is evaluated each tick.
- **Anti-starvation Guarantee:** Time always dominates — a priority-0 query waiting long enough will eventually outsccore any priority-10 query.
- **Domain Diversity:** The main `getNextQueryToRun()` function prefers different domains than the last selected query.

## Query Grouping

- **EU Map-based Domains (DE, ES, NL, PL, BE, SE, CH):** When the scheduler picks a query, it checks for sibling queries sharing the same `eventId + domain`. If found, `runQueryGroup.js` executes a **single API fetch** and evaluates each query's criteria independently in memory via `evaluateAvailability.js`. This eliminates redundant API calls.
- **FR Séance-based Grouping:** FR queries sharing the same `eventId + seanceId` (or `eventDate` if no séance) are grouped and executed sequentially in one scheduler tick. The `frCache` reuses séance, pricing grid, and interactive seat map data (with a 30-second TTL), completely eliminating redundant heavy API fetches and delays across the group.
- **ANDRE (Paylogic) Grouping:** ANDRE queries sharing the same `eventId` are grouped and executed sequentially. The first query makes the full Paylogic API call (sales → storefront → seating), and subsequent siblings reuse the shared seat data for evaluation only (zero HTTP calls).
- **FIFA / FIFA_SHOP Grouping:** FIFA and FIFA_SHOP queries sharing the same `eventId` are grouped and executed sequentially. The first query makes the full API call (using Puppeteer and harvester session synchronization), and subsequent siblings reuse the shared availability data for evaluation (zero HTTP calls).
- **Non-groupable Domains:** UK and MX (quickpicks API) continue to use individual execution.

## Scraper Execution (`fetchers/fetch-*`)

- **Dynamic Price Maps (`priceMapFetcher.js`):** European Ticketmaster scrapers (DE, ES, NL, BE, SE, CH, PL, FR) fetch the event page HTML to extract `__NEXT_DATA__` and construct a dynamic `priceType -> priceLevel -> price` mapping using `getPriceMap()`. This ensures accurate cents-level pricing evaluations.
- **Section Sorting (`classifyManifestSection.js`):** Manifest sections are classified into priority buckets (Floor/Standing, Premium named Loge/Box, non-numeric codes, and numeric seating sections) using `sortManifestSections()`.
- **Broad Availability Mode:** If `section` is null or empty, the scraper operates in Broad Availability Mode, matching *any* active section.
- **Multiple Sections:** EU map-based domains handle multi-section queries in a single API call — the `evaluateAvailability.js` module evaluates all sections against the shared response in memory. UK and MX require per-section API calls due to their quickpicks API design. FIFA, FR, TicketOne, Funcode (HU), Andre Rieu, and Ticketmaster IT do NOT split multi-section queries into separate HTTP requests; they fetch all sectors in a single response and evaluate them internally.
- **Seat Validations:** `minSeats` enforces consecutive (adjacent) seat detection — seats are grouped by section → row, sorted by position, and evaluated via sliding window for N sequential positions. This is NOT a total count check. See [FETCHER_CONTRACT.md](file:///Users/isacancabuk/ticketmasteruk/FETCHER_CONTRACT.md) for the full behavioral contract.
- **Returns:** Scrapers return `isAvailable`, `foundPrice` (or a special `-1` price flag), `priceExceeded`, an array of `foundSections`, and crucially, the stadium-wide **`placesCount`** representing the absolute total of active tickets.
- **Seating Manifest Caching (`venueSectionCache.js`):** A custom file-based cache for storing venue seating structures (e.g. mapping TicketOne sectors/categories) to prevent redundant heavy scrapes and API calls.

## 🍪 Automated Cookie Harvesting & Keep-Alive Daemon

To prevent Akamai 403 blocks and DataDome queue barriers, the architecture integrates browser-driven dynamic cookie harvesting engines (`fr-harvester.js`, `fifa-harvester.js`, and `shop-harvester.js`):
- **100% Session Profile Isolation:** Puppeteer instances are run inside isolated browser profiles (`fifa-session-puppeteer`, `fr-session-puppeteer`, and `shop-session-puppeteer`) to completely prevent cookies from merging or locking local files.
- **Akamai Telemetry Keep-Alive:** Instead of simply saving cookies, a scheduler triggers page reloads every 2.5 to 3.5 minutes (randomized) in the browser context. This fires native cryptographic telemetry checks, keeping `_abck` sessions active indefinitely.
- **Session/Token Providers:** Dedicated modules manage cookies and API tokens:
  - `huCookieProvider.js` fetches and maintains cookies for Funcode Hungary (`HU`).
  - `ticketoneTokenProvider.js` manages and caches OAuth/API session tokens for TicketOne, writing them to `backend/ticketone-tokens/`.
  - `itShopCookieProvider.js` harvesters write cookies to `backend/shop-it-cookies/` for Shop Ticketmaster IT.
- **System Sync:** The Express backend server automatically reads fresh cookies/tokens and overrides its outgoing header payload. It aligns its `User-Agent` to perfectly match the browser fingerprint that generated the cookie.
- **Watcher Exclusions:** Node watchers are configured to ignore mutations on `fr-cookies.json`, `fifa-cookies.json`, `shop-it-cookies/`, and `ticketone-tokens/` to prevent reboot loops during backend execution.

## 📊 Live Seating Availability Engine (`placesCount`)

The system aggregates the absolute available seat counts across **all active domains** (FR, BE, CH, DE, ES, NL, PL, SE, UK, MX, FIFA, HU, IT - Ticketmaster & TicketOne, and ANDRE):
- **Map-Based TM Domains:** Scrapes interactive SVG seatmap data, parses categories and rows, and filters duplicates using a unique `Set` to prevent overlapping count issues.
- **List/Quickpicks TM Domains (UK, MX):** Dynamically extracts the absolute available seat count directly from the top-level `"total"` response parameters.
- **FIFA / TicketOne / Funcode / Andre Rieu:** Accumulates seating category/block ticket availability counts parsed from raw APIs.
- **Decoupled Constraint Evaluation:** The `placesCount` is completely independent of user active section filters or `minSeats` constraints. It maps the stadium-wide ticket environment at all times, while alerts/found flags still strictly validate filters.

## The Status System (Backend vs Frontend)

The backend schema only tracks: `FINDING, FOUND, STOPPED, PURCHASED, ERROR`.
The frontend relies on combinations of fields to render a derived "Display Status":
- If `status === "PURCHASED"` -> `Alındı` (Explicitly marked purchased tickets accurately transition and remain visible with final profit details)
- If `priceExceeded == true` and `foundPrice != null` -> `Fiyat Aşıldı`
- If `status === "FOUND"` -> `Bulundu`
- If `status === "ERROR"` -> `HATA` (regardless of `isAvailable`)
- **Pill Badge Stretching:** The placesCount circular indicator next to the card logo removes the fixed `24px` width. For 3-4 digit counts (e.g. `1536`), it leverages `minWidth: "24px"` and `padding: "0 6px"` inline parameters with tailwind `rounded-full` classes to gracefully adapt into an elegant capsule.

- **Logs sparkline trend visualizer & Faceted Filters:**
  - **High-Performance Seating Trend Chart:** Historical check record availability (`CheckResult.placesCount`) is aggregated directly in PostgreSQL via a dedicated raw SQL endpoint (`/queries/:id/trend?range=...`). This aggregates by **hour** (for `24h` and `7d` ranges) and by **day** (for `all` history). The frontend modal renders a scrollable vertical-bar sparkline chart with responsive column widths and custom dynamic tooltips/labels. "Latency" is replaced with business-centric "Bilet Sayısı" metrics in log grids.
  - **Faceted Ticket Count Filters:** The dashboard integrates a range-based multi-select filter (`0`, `1-50`, `50-100`, `100-500`, `500+`). The filter uses faceted cross-filtering: selecting a range instantly updates lists, but leaves the counts on sibling ranges in the same group unaffected, allowing intuitive multi-selection.

## Telegram Notification Triggers

- Notifications do not fire on every `runQuery`. They fire on state edge transitions (e.g. `Finding -> Found`) evaluated in `buildNotificationDecision.js`.
- Because `runQuery.js` retains `isAvailable` during an `ERROR` state, a `FOUND -> ERROR -> FOUND` sequence will *not* trigger a duplicate notification, keeping channels quiet during temporary IP blocks.
- Localized entirely in Turkish and statically injects the calculated profit/loss margin, found section, user `description` notes, and individual ticket pricing if `minSeats > 1`.
- If GOGO Price (`gogoPrice`) or Tix Price (`tixPrice`) are present, they are dynamically formatted and appended as `🟣 GOGO Fiyatı` or `🟣 Tix Fiyatı` within the notification.
- Absolute stadium available ticket count (`placesCount`) is appended prominently at the bottom of the notification.

---

## 💱 Multi-Currency & FX Architecture

Because Ticketmaster domains span multiple currencies (e.g., TM DE in EUR, TM UK in GBP) while a reseller's downstream marketplace might use a different currency, the architecture decouples prices from explicit single currencies:

### Design Implementation
- **Schema Separation:** The system explicitly tracks the intended currency of the sale via `salePriceCurrency`. `maxPrice` is an operational constraint running natively against the domain API without FX processing.
- **Base/Target Currency Maps:** A constant mapping `DOMAIN_CURRENCY` dictates the expected currency format of `foundPrice` per provider/region (supporting EUR, GBP, USD, PLN, SEK, CHF, MXN, and HUF).
- **Exchange Rate Engine:**
  - Integrated via `fxService.js`, the platform pulls daily rates from the **Frankfurter** open-source API.
  - The provider is abstracted gracefully to fallback against failures, maintaining a 24-hour cache (TTL).
- **Asymmetric Rendering:**
  - Front-end fetches rely on the Backend `enrichQueryResponse.js` enriching queried tickets with calculated `profitLoss` and `profitLossCurrency` before browser presentation.
  - Telegram messages process cross-currency margins dynamically before dispatch.

---

## 🎨 Theme & Appearance System

The frontend features a fully integrated dynamic theme system supporting seamless dark and light modes:
- **Context Management (`ThemeContext.jsx`):** A custom React Context Provider wraps the application to manage the active theme.
- **Local Storage Caching:** User selections are saved to `localStorage` under the `"theme"` key for persistence across sessions.
- **System Preference Sync:** Dynamically listens to the operating system's media queries (`prefers-color-scheme: dark`) and automatically applies the correct theme if no manual override is defined in local storage.
- **CSS Variable Integration (`index.css`):** Utilizes custom CSS variables (e.g., `--bg-app`, `--bg-card`, `--text-primary`, `--border-card`) declared within `:root` and `:root[data-theme="dark"]` for complete, transition-smoothed theme mapping on structural containers.
