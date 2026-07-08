# CODEBASE MAP

This document maps the Ticket Availability Checker repository to quickly point you to the responsible code for any given feature.

See also:
- [ARCHITECTURE.md](file:///Users/isacancabuk/ticketmasteruk/ARCHITECTURE.md) - System architecture details and dynamic logic flows.
- [API_ENDPOINTS.md](file:///Users/isacancabuk/ticketmasteruk/API_ENDPOINTS.md) - Detailed map of external & regional API endpoints queried by scrapers.
- [FETCHER_CONTRACT.md](file:///Users/isacancabuk/ticketmasteruk/FETCHER_CONTRACT.md) - Mandatory behavioral contract for all fetchers: parameter definitions, return types, and evaluation rules.
- [CURRENT_STATE.md](file:///Users/isacancabuk/ticketmasteruk/CURRENT_STATE.md) - Feature implementation checklist and parameters reference.
- [CHANGE_SURFACE.md](file:///Users/isacancabuk/ticketmasteruk/CHANGE_SURFACE.md) - Summary of structural updates and codebase modifications.

## Top-Level Project Structure

```text
/
├── backend/    # Node.js + Express + Prisma backend
├── frontend/   # React + Vite frontend
```

## Backend Map (`/backend`)

The backend is a Node.js Express server structured around Prisma ORM.

### Entry & Core
- `package.json` / `package-lock.json` - Node dependencies.
- `src/index.js` - Main entry point. Initializes Express server, configures CORS, mounts routes, and starts the background scheduler.
- `src/prisma.js` - Initializes the Prisma database client adapter.

### Database (`/backend/prisma`)
- `prisma/schema.prisma` - Defines `Query` and `CheckResult` models, enums (`QueryStatus`), fields (`description`, `gogoPrice`, `tixPrice`, `salesSite`, `placesCount`, `priority`), and indexing configurations. Composite index on `[domain, status, priority, lastCheckedAt]` for scheduler performance. Unique constraints have been removed to support identical query overlaps.

### API Routes (`/backend/src/routes`)
- `query.routes.js` - Defines all REST endpoints (`GET /`, `POST /`, `PATCH /:id`, `DELETE /:id`, etc.) including high-performance dynamic DB-aggregated logs `/queries/:id/trend`. Handles query payload validations (such as converting GOGO, Tix, and Max prices between decimals and cents), DB mutations, logs querying, and section manifest hooks.

### Manifests (`/backend/src/manifests`)
- Centralized helper scripts fetching section layouts across countries.
- `fetchFRManifestSections.js`, `fetchBEManifestSections.js`, `fetchCHManifestSections.js`, `fetchDEManifestSections.js`, `fetchESManifestSections.js`, `fetchMXManifestSections.js`, `fetchNLManifestSections.js`, `fetchPLManifestSections.js`, `fetchSEManifestSections.js`, `fetchUKManifestSections.js` - Dynamic scripters executing cross-domain section scrapes, sorted via `classifyManifestSection.js`.
- `fetchHUManifestSections.js`, `fetchTicketOneManifestSections.js`, `fetchITManifestSections.js`, `fetchANDREManifestSections.js` - Dedicated layout fetchers for Hungary (Funcode), TicketOne, Ticketmaster IT, and Andre Rieu.
- `fetchFIFAManifestSections.js` - Specialized helper that returns static FIFA seating category options.

### Services (`/backend/src/services`)
Centralized business logic for processing queries.
- `runQuery.js` - Executes scraper cycles. For EU map-based domains (DE, ES, NL, PL, BE, SE, CH), makes a single direct HTTP call to the availability API and evaluates via `evaluateAvailability.js`. For other domains (UK, MX, FR, FIFA, IT, HU, ANDRE) and custom site integrations (TicketOne, Funcode, Andre Rieu, Ticketmaster IT/Shop IT), calls per-domain fetchers. Processes pricing validations, retains previous availability during failures, and records outcomes (including `placesCount`) to `CheckResult`.
- `runQueryGroup.js` - Grouped execution service for EU map-based domains. Performs a **single API fetch** per event, then evaluates each sibling query’s criteria independently in memory via `evaluateAvailability.js`. Eliminates redundant API calls for queries sharing the same eventId + domain.
- `evaluateAvailability.js` - Shared in-memory evaluation module. Processes raw availability API response `groups` and `offers` against query criteria (section, minSeats, maxPrice). Provides `evaluateAvailability()`, `calculatePlacesCount()`, and `buildOffersMap()` functions.
- `getNextQueryToRun.js` - Priority-weighted database queue selection using quadratic scoring: `score = seconds × (1 + priority²)`. Contains per-lane selector functions (UK, non-UK, FR, MX, FIFA) each using a candidate pool of 50 queries.
- `priceMapFetcher.js` - Dynamic scraper helper that parses Ticketmaster `__NEXT_DATA__` JSON block structure to construct event `priceType -> priceLevel -> price` cents-level mappings. Caches results in-memory.
- `frCookieHelper.js` - Dynamic helper reading harvested French cookies and mapping corresponding User-Agents.
- `fxService.js` - Exchange rate provider using the **Frankfurter API**. Incorporates a 24-hour cache.
- `sendTelegramMessage.js` - Low-level Telegram Bot client.
- `buildNotificationDecision.js` - Rules for determining whether a query check state transition warrants a Telegram alert.
- `buildTelegramMessage.js` - Constructs Turkish-formatted notifications. Integrates dynamic currency calculations, per-seat pricing details, GOGO/Tix reference benchmarks, description notes, found section markers, and absolute ticket numbers (`placesCount`).

### Scheduler (`/backend/src/scheduler`)
- `startScheduler.js` - The check loop implementation using sequential non-overlapping checking. Contains query grouping detection: EU domains are grouped by `eventId + domain` and routed to `runQueryGroup.js`; FR queries are grouped by `eventId + seanceId` and executed sequentially with `frCache` reuse (séance data, pricing grids, and interactive seat maps). UK, MX, FIFA use individual execution. Supports interactive CLI selection (`start.js`) to choose specific scheduler and harvester modules.

### Scraping / Verification (`/backend/src/fetchers`)
- Scrapers performing exact site API checks.
- `fetch-fr.js`, `fetch-de.js`, `fetch-es.js`, `fetch-nl.js`, `fetch-be.js`, `fetch-se.js`, `fetch-ch.js`, `fetch-pl.js` - Scrapers for European regions. Integrate with `priceMapFetcher` to map dynamic seat prices, and parse stadium-wide availability counts.
- `fetch-uk.js` - Ticketmaster UK scraper wrapping quickpicks API, reading top-level `"total"` ticket count numbers.
- `fetch-mx.js` - Ticketmaster Mexico scraper supporting alphanumeric IDs, reading top-level `"total"` ticket count numbers.
- `fetch-fifa.js` - Resilient specialized scraper for FIFA using puppeteer, intelligent request throttling (15s minimum), and active session-cookie refreshes.
- `fetch-hu.js` - Dedicated scraper for Funcode Hungary (`HU`) parsing stadium layout structures and ticket categories.
- `fetch-ticketone.js` - Scraper for TicketOne IT leveraging session tokens to check seating availability.
- `fetch-andre.js` - Scraper for Andre Rieu events via Paylogic protected API. Uses UUID-based section/product mapping, consecutive seat detection, and supports grouped execution via `_sharedData`. See [FETCHER_CONTRACT.md](file:///Users/isacancabuk/ticketmasteruk/FETCHER_CONTRACT.md).
- `fetch-it.js` & `fetch-it-shop.js` - Scrapers for Ticketmaster Italy and Shop Ticketmaster Italy, which leverage localized token/cookie provider managers.
- `fr-harvester.js` & `fifa-harvester.js` - Automated browser cookie harvesting & Akamai/DataDome keep-alive engines running Puppeteer.
- `shop-harvester.js` - Background cookie harvesting daemon running Puppeteer for Shop Ticketmaster IT.

### Utilities (`/backend/src/utils`)
- `enrichQueryResponse.js` - Calculates cross-currency profit/loss (`salePrice - FX(foundPrice)`) before sending query records to the frontend.
- `classifyManifestSection.js` - Groups and prioritizes event section codes (Floor/Standing, Premium Named, seating tiers) for elegant listing inside the Section Picker dropdown.
- `fetchEventMetadata.js` - Extracts date/location schema details using LD+JSON markup.
- `parseTicketmasterUrl.js` - Extracts ID, site, domain, and slugs from urls (now supporting TicketOne, Funcode, Andre Rieu, Ticketmaster IT).
- `normalizeError.js` - Parses connection issues into human-readable logs.
- `currencyConfig.js` - Mappings for regional native currencies and supported sale selections (includes HUF and IT mappings).
- `huCookieProvider.js` - Dedicated cookie supplier for Hungarian Funcode endpoints.
- `itShopCookieProvider.js` - Multi-profile cookie harvester and store client for Shop Ticketmaster IT.
- `ticketoneTokenProvider.js` - Retrieves and maintains TicketOne API tokens.
- `venueSectionCache.js` - In-memory/filesystem mapping cache for seating codes.

---

## Frontend Map (`/frontend`)

The frontend is a Vite + React SPA styled via Vanilla CSS and dynamic CSS Modules.

### Entry & Core
- `src/main.jsx` - Renders React root element wrapped in `ThemeProvider`.
- `src/App.jsx` - Route paths config. Manages loader queries fetches and actions (create, stop, edit, delete, purchase, resume).
- `src/ThemeContext.jsx` - React Context governing dark/light themes, localStorage caching, and system media query sync.
- `src/api.js` - Centralized fetch wrapper resolving backend API paths.
- `src/RootLayout.jsx` - Lays out visual structure of Header and Main, incorporating the ThemeToggle.
- `src/index.css` - Declares standard light and dark mode CSS variables (`[data-theme="dark"]`), fonts, cards status styles, and global appearance transitions.

### Components - Header (`/frontend/src/Header`)
- `HeaderSection.jsx` - Renders creation grid form (4-column layout, last row uses internal 5-column grid), validating fields (Url, Sections, Min Seats, Max Price, GOGO Price, Tix Price, Sale Price, Priority, description, salesSite). Submit button is inline with the last row.
- `SectionPicker.jsx` & `SectionPicker.module.css` - Overlay picker presenting visual section codes, complete with real-time text query filtering.
- `Input.jsx` & `Button.jsx` - Primitive reusable form controls.

### Components - Main UI (`/frontend/src/Main`)
- `MainSection.jsx` - Renders Dashboard panels, organizing queries by active status.
- `FilterBar.jsx` & `FilterBar.module.css` - Custom widgets (text searches, sort lists, status filters, platform dropdowns, and filters reset).
- `ThemeToggle.jsx` & `ThemeToggle.module.css` - SVG-rendered light/dark toggle switcher.
- `Card.jsx` & `Card.module.css` - Cards displaying active check information, calculating visual profits/losses, showing benchmark rates (GOGO/Tix), presenting found section values, and an inline-editable **priority dot selector** (10 colored dots, click-to-adjust via API PATCH).
- `QueryModal.jsx` & `QueryModal.module.css` - Dialog presenting metrics, details log tables, visual query editing controls, and the range-aware DB-aggregated seating availability trend sparkline charts.
