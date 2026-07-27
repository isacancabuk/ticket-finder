# CODEBASE MAP

This document maps the Ticket Availability Checker repository to quickly point you to the responsible code for any given feature.

See also:
- [ARCHITECTURE.md](file:///Users/isacancabuk/ticketmasteruk/ARCHITECTURE.md) - System architecture details, secondary integration, and dynamic logic flows.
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

---

## Backend Map (`/backend`)

The backend is a Node.js Express server structured around Prisma ORM, split cleanly into `primary/`, `secondary/`, `shared/`, `routes/`, and `middleware/`.

### Entry & Core
- `package.json` / `package-lock.json` - Node dependencies.
- `start.js` - Interactive 3-level CLI menu launcher (Category: All / Primary / Secondary → Type: Scheduler / Harvester → Specific Mode).
- `src/index.js` - Main entry point. Initializes Express server, configures CORS, mounts routes (`/api/auth`, `/api/queries`, `/api/secondary`), and starts selected background schedulers.
- `src/prisma.js` - Initializes the Prisma database client adapter.

### Database (`/backend/prisma`)
- `prisma/schema.prisma` - Defines Prisma models:
  - **Primary:** `Query` and `CheckResult` models, enums (`QueryStatus`), fields (`orderNo`, `description`, `gogoPrice`, `tixPrice`, `salesSite`, `placesCount`, `priority`).
  - **Secondary:** `SecondaryQuery`, `SecondaryCheckResult`, `SecondaryEvent` models, fields for multi-site tracking (`eventUrl`, `section`, `stubhubEventUrl`, `stubhubSection`, `foundPrice`, `bestSite`, `viagogoPrice`, `stubhubPrice`, `eventCountry`, etc.).

### API Routes (`/backend/src/routes`)
- `query.routes.js` - Primary REST endpoints (`GET /`, `POST /`, `PATCH /:id`, `DELETE /:id`, `/queries/:id/trend`, etc.) handling primary query mutations, trend analytics, and section manifest fetching.
- `secondary.routes.js` - Secondary REST endpoints (`GET /`, `POST /queries`, `POST /search-events`, `GET /manifest-sections`, `PATCH /:id`, `DELETE /:id`, etc.) managing multi-site secondary ticket queries, search, and manifests.
- `auth.routes.js` - Authentication endpoints (`/login`, `/me`).

### Middleware (`/backend/src/middleware`)
- `authMiddleware.js` - Admin token authorization middleware (`requireAuth`).

### Shared (`/backend/src/shared`)
- `fxService.js` - Exchange rate provider using the Frankfurter API with 24-hour in-memory caching. Shared across Primary and Secondary modules.
- `classifyManifestSection.js` - Helper utility for classifying and sorting manifest sections (Floor/Standing, Premium Named, Numeric Tiers).

---

### Primary Architecture (`/backend/src/primary`)

Contains all logic, services, and scrapers specific to primary ticket source checking (Ticketmaster, FIFA, TicketOne, Funcode, etc.).

#### Primary Manifests (`/backend/src/primary/manifests`)
- Centralized manifest fetcher scripts: `fetchUKManifestSections.js`, `fetchDEManifestSections.js`, `fetchFRManifestSections.js`, `fetchESManifestSections.js`, `fetchNLManifestSections.js`, `fetchBEManifestSections.js`, `fetchPLManifestSections.js`, `fetchSEManifestSections.js`, `fetchCHManifestSections.js`, `fetchMXManifestSections.js`, `fetchHUManifestSections.js`, `fetchITManifestSections.js`, `fetchTicketOneManifestSections.js`, `fetchANDREManifestSections.js`, `fetchFIFAManifestSections.js`, `fetchStDefranceManifestSections.js`, `fetchFansaleManifestSections.js`.

#### Primary Services (`/backend/src/primary/services`)
- `runQuery.js` - Single query execution pipeline. Handles single direct HTTP calls for EU map-based domains or delegates to domain fetchers for non-EU domains. Updates `CheckResult` records.
- `runQueryGroup.js` - Grouped execution service for EU map-based domains. Performs a single API fetch per event, evaluating sibling queries in memory via `evaluateAvailability.js`.
- `evaluateAvailability.js` - Shared in-memory evaluation engine processing raw availability responses against query criteria.
- `getNextQueryToRun.js` - Priority-weighted queue selector using quadratic scoring: `score = seconds × (1 + priority²)`.
- `priceMapFetcher.js` - Parses `__NEXT_DATA__` JSON payloads to build dynamic price maps.
- `buildNotificationDecision.js` - Rules determining state transitions for Telegram notifications.
- `buildTelegramMessage.js` - Formats Turkish Telegram notifications with FX conversions, per-seat details, and stadium ticket counts.
- `sendTelegramMessage.js` - Low-level Telegram Bot HTTP client.

#### Primary Scheduler (`/backend/src/primary/scheduler`)
- `startScheduler.js` - Sequential check loop supporting EU domain grouping, FR séance grouping, and per-lane interval ticks.

#### Primary Fetchers & Harvesters (`/backend/src/primary/fetchers`)
- Scrapers: `fetch-uk.js`, `fetch-fr.js`, `fetch-de.js`, `fetch-es.js`, `fetch-nl.js`, `fetch-be.js`, `fetch-se.js`, `fetch-ch.js`, `fetch-pl.js`, `fetch-mx.js`, `fetch-fifa.js`, `fetch-fifa-shop.js`, `fetch-hu.js`, `fetch-ticketone.js`, `fetch-andre.js`, `fetch-it.js`, `fetch-it-shop.js`, `fetch-stdefrance.js`, `fetch-fansale.js`.
- Harvester Daemons: `fr-harvester.js`, `fifa-harvester.js`, `fifa-shop-harvester.js`, `stdefrance-harvester.js`, `ticketone-harvester.js`, `shop-it-harvester.js`.

#### Primary Utilities (`/backend/src/primary/utils`)
- `enrichQueryResponse.js` - Calculates cross-currency profit/loss before sending query records to frontend.
- `fetchEventMetadata.js` - Extracts event metadata from URLs and structured LD+JSON markup.
- `parseTicketmasterUrl.js` - URL parser mapping event ID, domain, and platform type.
- `normalizeError.js` - Parses connection issues into human-readable logs.
- `currencyConfig.js` - Maps regional native currencies and supported sale currencies.
- Provider helpers: `huCookieProvider.js`, `itShopCookieProvider.js`, `ticketoneTokenProvider.js`, `fansaleBrowserProvider.js`, `frCookieHelper.js`, `venueSectionCache.js`, `ukSectionMapper.js`, `mxSectionMapper.js`, `resolvePageExperience.js`, `fetchTicketSelection.js`.

---

### Secondary Architecture (`/backend/src/secondary`)

Contains all modules for secondary reseller marketplace checking (Viagogo & StubHub).

- **`secondary/fetch/`**:
  - `fetchViagogoAvailability.js` - Viagogo page scraper parsing `index-data` script tags across quantities (`minSeats` to `minSeats+3`). Multiplies per-ticket price by quantity to return total group price in EUR cents.
  - `fetchStubhubAvailability.js` - StubHub Inventory API scraper querying bundled pricing and splitVectors. Multiplies per-ticket price by `minSeats` to return total group price in EUR cents.
- **`secondary/search/`**:
  - `viagogoSearch.js` - Viagogo event search scraper extracting event details, IDs, and `countryName`/`eventCountry`.
  - `stubhubSearch.js` - StubHub search API client resolving event IDs and `eventCountry`.
- **`secondary/manifest/`**:
  - `fetchViagogoManifestSections.js` - Fetches and classifies Viagogo section maps.
  - `fetchStubhubManifestSections.js` - Fetches and classifies StubHub section maps.
- **`secondary/scheduler/`**:
  - `getNextSecondaryQuery.js` - Selects eligible secondary queries for a target site using `SITE_FIELDS` registry.
  - `runSecondaryQuery.js` - Runs site fetchers, computes best price across all sites (`computeBestPrice`), and updates `SecondaryQuery` & `SecondaryCheckResult`.
  - `startSecondaryScheduler.js` - Periodically ticks the secondary check loops for Viagogo and StubHub.
- **`secondary/shared/`**:
  - `stubhubCookieStore.js` - Manages StubHub Hawk authorization headers and persistent session cookies.

---

## Frontend Map (`/frontend`)

The frontend is a Vite + React SPA styled via Vanilla CSS and dynamic CSS Modules, structured into `Primary/`, `Secondary/`, and `Shared/`.

### Core & Layout
- `src/main.jsx` - Renders React root element wrapped in `ThemeProvider` and `AuthContext`.
- `src/App.jsx` - Configures Router paths (`/` for Primary, `/secondary` for Secondary).
- `src/ThemeContext.jsx` - React Context governing dark/light themes and localStorage caching.
- `src/AuthContext.jsx` - React Context governing admin login state and authorization headers.
- `src/api.js` - Centralized fetch wrapper handling API communication.
- `src/index.css` - Declares global CSS variables, fonts, card status styling, and theme tokens.

### Shared UI Components (`/frontend/src/Shared`)
- `Button.jsx` & `Button.module.css` - Primitive button controls.
- `Input.jsx` & `Input.module.css` - Primitive input controls.
- `SectionPicker.jsx` & `SectionPicker.module.css` - Section picker overlay with search filtering.
- `ThemeToggle.jsx` & `ThemeToggle.module.css` - Light/dark mode SVG switcher.
- `AdminToggle.jsx` & `AdminToggle.module.css` - Admin login/logout dialog trigger.
- `PageNavToggle.jsx` & `PageNavToggle.module.css` - Switcher toggling between Primary and Secondary pages.
- `Card.module.css` & `FilterBar.module.css` - Core reusable styling for query cards and filter bars.

### Primary UI (`/frontend/src/Primary`)
- `PrimaryLayout.jsx` - Layout wrapper for Primary view (Header, Main, Nav Toggles).
- `PrimaryHeader.jsx` & `PrimaryHeader.module.css` - Creation form grid for Primary queries.
- `PrimaryMain.jsx` - Primary dashboard managing query lists by active status.
- `PrimaryCard.jsx` - Cards displaying primary check metrics, GOGO/Tix reference rates, profit/loss, placesCount badge, and inline priority dots.
- `PrimaryFilterBar.jsx` - Filter bar for Order No/Event Name search, Status, Platform, Country, Sort, and Ticket Count range badges.
- `PrimaryQueryModal.jsx` & `PrimaryQueryModal.module.css` - Log details dialog and seating availability trend sparkline chart ("BKP/Bilet Trendi").

### Secondary UI (`/frontend/src/Secondary`)
- `SecondaryLayout.jsx` - Layout wrapper for Secondary view.
- `SecondaryHeader.jsx` & `SecondaryHeader.module.css` - Header form searching Viagogo/StubHub events, section picking, orderNo matching, and creating secondary queries.
- `SecondaryMain.jsx` - Secondary dashboard panel rendering secondary query cards.
- `SecondaryCard.jsx` - Cards displaying secondary query status, `eventCountry` flag icons, Viagogo/StubHub per-site prices, best site highlight, profit/loss, and priority dots.
- `SecondaryFilterBar.jsx` - Filter bar tailored for Secondary queries: Order No / Event Name search, Date sort, Profit sort, Country filter (`eventCountry`), Sales site filter (`salesSite`), Ticket count range filter (`placesCount`), and Status filters.
- `SecondaryQueryModal.jsx` & `SecondaryQueryModal.module.css` - Details modal showing check logs and site-specific price history.
