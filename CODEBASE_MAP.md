# CODEBASE MAP

This document maps the Ticket Availability Checker repository to quickly point you to the responsible code for any given feature.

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
- `prisma/schema.prisma` - Defines `Query` and `CheckResult` models, enums (`QueryStatus`), fields (`description`, `gogoPrice`, `tixPrice`, `salesSite`, `placesCount`), and indexing configurations. Unique constraints have been removed to support identical query overlaps.

### API Routes (`/backend/src/routes`)
- `query.routes.js` - Defines all REST endpoints (`GET /`, `POST /`, `PATCH /:id`, `DELETE /:id`, etc.). Handles query payload validations (such as converting GOGO, Tix, and Max prices between decimals and cents), DB mutations, logs querying, and section manifest hooks.

### Manifests (`/backend/src/manifests`)
- Centralized helper scripts fetching section layouts across countries.
- `fetchFRManifestSections.js`, `fetchBEManifestSections.js`, `fetchCHManifestSections.js`, `fetchDEManifestSections.js`, `fetchESManifestSections.js`, `fetchMXManifestSections.js`, `fetchNLManifestSections.js`, `fetchPLManifestSections.js`, `fetchSEManifestSections.js`, `fetchUKManifestSections.js` - Dynamic scripters executing cross-domain section scrapes, sorted via `classifyManifestSection.js`.
- `fetchFIFAManifestSections.js` - Specialized helper that returns static FIFA seating category options.

### Services (`/backend/src/services`)
Centralized business logic for processing queries.
- `runQuery.js` - Executes scraper cycles, processes pricing validations, retains previous availability during failures, and records outcomes (including `placesCount`) to `CheckResult`.
- `getNextQueryToRun.js` - Round-robin style database queue selection.
- `priceMapFetcher.js` - Dynamic scraper helper that parses Ticketmaster `__NEXT_DATA__` JSON block structure to construct event `priceType -> priceLevel -> price` cents-level mappings. Caches results in-memory.
- `frCookieHelper.js` - Dynamic helper reading harvested French cookies and mapping corresponding User-Agents.
- `fxService.js` - Exchange rate provider using the **Frankfurter API**. Incorporates a 24-hour cache.
- `sendTelegramMessage.js` - Low-level Telegram Bot client.
- `buildNotificationDecision.js` - Rules for determining whether a query check state transition warrants a Telegram alert.
- `buildTelegramMessage.js` - Constructs Turkish-formatted notifications. Integrates dynamic currency calculations, per-seat pricing details, GOGO/Tix reference benchmarks, description notes, found section markers, and absolute ticket numbers (`placesCount`).

### Scheduler (`/backend/src/scheduler`)
- `startScheduler.js` - The check loop implementation using sequential non-overlapping checking. Supports interactive CLI selection (`start.js`) to choose specific scheduler and harvester modules.

### Scraping / Verification (`/backend/src/fetchers`)
- Scrapers performing exact site API checks.
- `fetch-fr.js`, `fetch-de.js`, `fetch-es.js`, `fetch-nl.js`, `fetch-be.js`, `fetch-se.js`, `fetch-ch.js`, `fetch-pl.js` - Scrapers for European regions. Integrate with `priceMapFetcher` to map dynamic seat prices, and parse stadium-wide availability counts.
- `fetch-uk.js` - Ticketmaster UK scraper wrapping quickpicks API, reading top-level `"total"` ticket count numbers.
- `fetch-mx.js` - Ticketmaster Mexico scraper supporting alphanumeric IDs, reading top-level `"total"` ticket count numbers.
- `fetch-fifa.js` - Resilient specialized scraper for FIFA using puppeteer, intelligent request throttling (15s minimum), and active session-cookie refreshes.
- `fr-harvester.js` & `fifa-harvester.js` - Automated browser cookie harvesting & Akamai/DataDome keep-alive engines running Puppeteer.

### Utilities (`/backend/src/utils`)
- `enrichQueryResponse.js` - Calculates cross-currency profit/loss (`salePrice - FX(foundPrice)`) before sending query records to the frontend.
- `classifyManifestSection.js` - Groups and prioritizes event section codes (Floor/Standing, Premium Named, seating tiers) for elegant listing inside the Section Picker dropdown.
- `fetchEventMetadata.js` - Extracts date/location schema details using LD+JSON markup.
- `parseTicketmasterUrl.js` - Extracts ID, site, domain, and slugs from urls.
- `normalizeError.js` - Parses connection issues into human-readable logs.
- `currencyConfig.js` - Mappings for regional native currencies and supported sale selections. selections.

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
- `HeaderSection.jsx` - Renders creation grid form, validating fields (Url, Sections, Min Seats, Max Price, GOGO Price, Tix Price, Sale Price, description, salesSite).
- `SectionPicker.jsx` & `SectionPicker.module.css` - Overlay picker presenting visual section codes, complete with real-time text query filtering.
- `Input.jsx` & `Button.jsx` - Primitive reusable form controls.

### Components - Main UI (`/frontend/src/Main`)
- `MainSection.jsx` - Renders Dashboard panels, organizing queries by active status.
- `FilterBar.jsx` & `FilterBar.module.css` - Custom widgets (text searches, sort lists, status filters, platform dropdowns, and filters reset).
- `ThemeToggle.jsx` & `ThemeToggle.module.css` - SVG-rendered light/dark toggle switcher.
- `Card.jsx` & `Card.module.css` - Cards displaying active check information, calculating visual profits/losses, showing benchmark rates (GOGO/Tix), and presenting found section values.
- `QueryModal.jsx` & `QueryModal.module.css` - Dialog presenting metrics, details log tables, and visual query editing controls.
