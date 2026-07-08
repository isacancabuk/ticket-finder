# CHANGE SURFACE

Use this guide to know exactly which files to edit when making common changes to the application.

## 1. Adding a new query input field
*e.g. adding a "description" constraint, note, "salesSite", "gogoPrice", "tixPrice", or "priority".*
- **`backend/prisma/schema.prisma`**: Add the field to the `Query` model. Create migration `npx prisma db push`.
- **`backend/src/routes/query.routes.js`**: Parse the field from `req.body` in `POST /` (for creation) and `PATCH /:id` (for editing). Add validation (e.g. convert decimal inputs to cents).
- **`frontend/src/App.jsx`**: Add it to the formData payloads in `rootAction` under `intent === "create"` and `intent === "edit"`.
- **`frontend/src/Header/HeaderSection.jsx`**: Add the visual input binding to `INPUTS` configuration const or forms.
- **`frontend/src/Main/Card.jsx`**: For inline-editable fields like `priority`, add click-to-adjust UI with direct PATCH API calls.
- **`frontend/src/Main/QueryModal.jsx`**: Add it to editing form fields inside the modal render logic.

## 2. Changing Prisma schema / database fields
- **`backend/prisma/schema.prisma`**: Make the change.
- **Action**: Always run `npx prisma db push` or `npx prisma migrate dev` directly after doing this. Restart the node process and regenerate Prisma clients.

## 3. Changing UI Card, Modal, or Filter Layout
- **`frontend/src/Main/Card.jsx` & `Card.module.css`**: Add/remove variables, handling flags, profit/loss formatting, and resell pricing pills (GOGO/Tix). Contains responsive capsule placesCount badge logic, and the click-to-copy note/order handler containing `e.stopPropagation()` and sliding toast structures.
- **`frontend/src/Main/QueryModal.jsx`**: Modify the Log table columns (e.g., "Bilet Sayısı"), details popup editing forms, and the CSS-based Vertical Sparkline Chart under the "Bilet Trendi" navigation tab.
- **`frontend/src/Main/FilterBar.jsx`**: Modify search queries, platform/country toggles, multi-select ticket count ranges (`0`, `1-50`, `50-100`, `100-500`, `500+`), or clean reset states.

## 4. Changing Status Logic
- **Backend Enums**: `backend/prisma/schema.prisma` inside `QueryStatus`.
- **Queue Logic**: `backend/src/services/getNextQueryToRun.js` so the loop knows whether to ignore this new status.
- **UI Mapping**: `frontend/src/Main/MainSection.jsx` (`getDisplayStatus`) and `frontend/src/Main/Card.jsx` (`STATUS_LABELS`).

## 5. Changing Availability Checking, Seating Counts & Scraping Logic
- **`backend/src/fetchers/fetch-*.js`**: Modify scraping logic (e.g., broad mode checking, seat mapping, or `placesCount` aggregations). Scrapers are structured by domain/site (FR, DE, ES, UK, MX, FIFA, HU, IT, ANDRE, TICKETONE). Note: EU fetchers (DE, ES, NL, etc.) are no longer called directly by `runQuery.js` — they remain available for standalone use but grouped/individual EU execution now uses direct HTTP + `evaluateAvailability.js`. **⚠️ All fetchers MUST comply with [FETCHER_CONTRACT.md](file:///Users/isacancabuk/ticketmasteruk/FETCHER_CONTRACT.md).** Key rules: `minSeats` means consecutive adjacent seats (not total count), `priceExceeded` requires valid seat groups to exist, `placesCount` is always unfiltered.
- **`backend/src/services/evaluateAvailability.js`**: Shared in-memory evaluation module. Processes raw API response `groups` and `offers` against query criteria (section, minSeats, maxPrice). Used by both `runQuery.js` (single queries) and `runQueryGroup.js` (grouped queries) for EU map-based domains.
- **`backend/src/services/runQueryGroup.js`**: Grouped execution service for EU map-based domains. Performs a single API fetch per event, then evaluates each sibling query's criteria independently via `evaluateAvailability.js`.
- **`backend/src/services/priceMapFetcher.js`**: Swapping or updating the algorithm that downloads event page HTML and extracts raw `__NEXT_DATA__` JSON price structures (`getPriceMap`).
- **`backend/src/services/runQuery.js`**: For EU domains, makes a single direct HTTP call to the availability API and evaluates via `evaluateAvailability.js`. For non-EU domains and custom site integrations (UK, MX, FR, FIFA, IT, HU, ANDRE, TICKETONE), calls per-domain fetchers. Maps results into DB mutations (including `placesCount` updates). Modifying how `isAvailable` or `foundSectionStr` are merged or retained across errors happens here.

## 5a. Managing Scheduler, Priority Scoring & Query Grouping
- **`backend/src/services/getNextQueryToRun.js`**: Contains the quadratic priority scoring formula (`1 + priority²`), candidate pool size, and per-lane selector functions. Modify to change how queries are selected each tick.
- **`backend/src/scheduler/startScheduler.js`**: The check loop implementation. Contains grouping detection logic (EU domain grouping by `eventId + domain`, FR séance grouping by `eventId + seanceId`, FIFA grouped execution). Routes queries to `runQueryGroup` (EU grouped), `runQuery` (individual/sequential), or sequential FR/FIFA execution.
- **`backend/start.js` & `backend/src/index.js`**: Interactive command-line selections for selecting and firing specific scheduler and harvester modules. Watcher ignores are placed inside backend nodemon packages.

## 5b. Managing Cookie Harvester Daemons
- **`backend/src/fetchers/fr-harvester.js`, `fifa-harvester.js`, & `shop-harvester.js`**: Contains Puppeteer real-browser automation parameters, browser profile configurations, page load URLs, and randomized reload timing blocks for FR, FIFA, and Ticketmaster IT Shop.
- **`backend/src/utils/huCookieProvider.js`, `ticketoneTokenProvider.js`, & `itShopCookieProvider.js`**: Houses session keeper/providers and cookie/token refreshers for Hungary (Funcode), TicketOne, and Shop Ticketmaster IT. Harvesters write cookies/tokens to `backend/fr-cookies.json`, `backend/fifa-cookies.json`, `backend/shop-it-cookies/` or `backend/ticketone-tokens/` directories, which nodemon is configured to ignore to prevent reboot loops.

## 6. Changing Telegram Notifications
- **`backend/src/services/buildTelegramMessage.js`**: Centralizing formatting logic for Telegram messages (e.g., adding local currency symbols, changing profit math markdown, adding ticket breakdowns, displaying GOGO and Tix reference prices, or appending the `description` field).
- **`backend/src/services/buildNotificationDecision.js`**: Modify rules for *when* a ping goes out.

## 7. Changing Section Picker UI, APIs, or Sorting
- **`backend/src/utils/classifyManifestSection.js`**: Swapping sorting priority tiers or regex tags (e.g., gold circle, standing, VIP loges, numeric tiers) to modify section classification order in the picker list.
- **`backend/src/routes/query.routes.js` & `backend/src/manifests/`**: The `GET /queries/manifest-sections` endpoint extracts sections by importing tools from the dedicated `manifests` directory (now including `fetchHUManifestSections.js`, `fetchTicketOneManifestSections.js`, `fetchITManifestSections.js`, and `fetchANDREManifestSections.js`).
- **`frontend/src/Header/HeaderSection.jsx` & `SectionPicker.jsx`**: The component fetching the sections and mutating the `sectionInputRef` natively. Includes search filter state logic. CSS updates live in `SectionPicker.module.css`.

## 8. Modifying Theme, Dark/Light Mode, or Visual Palette
- **`frontend/src/ThemeContext.jsx`**: Contains the state, system preference listeners (`matchMedia`), and local storage syncing for the dynamic theme setup.
- **`frontend/src/Main/ThemeToggle.jsx` & `ThemeToggle.module.css`**: Manages the dark/light SVG button UI rendering.
- **`frontend/src/index.css`**: Centralizes styling, color variables (`--bg-app`, `--border-card`), status colors, and transitions for light vs dark selectors.

---

## 💱 Managing Currency & FX Operations

### Changing sale price support (Adding new currencies)
- **`backend/src/utils/currencyConfig.js`**: Add the ISO code to `SUPPORTED_SALE_CURRENCIES` and map its symbol in `CURRENCY_SYMBOLS`.
- **`frontend/src/Header/HeaderSection.jsx`**: Add the new currency to the `CURRENCY_OPTIONS` array.
- **`frontend/src/Main/QueryModal.jsx`**: Add the new currency to `CURRENCY_OPTIONS` array so users can select it when editing.

### Modifying the exchange-rate provider
- **`backend/src/services/fxService.js`**: Swap or abstract the `Frankfurter` API calls with a new provider. Adjust the 24-hour cache TTL logic as necessary.

### Changing profit/loss calculations or behavior
- **`backend/src/utils/enrichQueryResponse.js`**: Houses the FX calculation logic (`calculateProfitLoss`) used before passing DB results out of `query.routes.js`.
- **`backend/src/services/buildTelegramMessage.js`**: Performs its own async isolated FX conversion logic to determine notification contents.
- **`maxPrice` logic**: Modifying `maxPrice` evaluates natively and remains insulated from FX inside `backend/fetch-de.js`, `backend/fetch-es.js`, and `backend/src/services/runQuery.js`.

### Changing pricing display in cards and modals
- **`frontend/src/Main/Card.jsx`** / **`QueryModal.jsx`**: Both now natively consume backend-computed `profitLoss` arrays. Altering how strings display is purely presentational inside these React components using `formatPrice()`.

### Supporting varying found-ticket currencies across providers
- **`backend/src/utils/currencyConfig.js`**: Map the domain explicitly using `DOMAIN_CURRENCY['ES'] = 'EUR'`. 
- **`backend/fetch-*.js`**: Scrapers do not evaluate the currency itself but strictly align with the mapping set inside `currencyConfig.js`.

---

## 9. API Endpoints Reference Map
- **[API_ENDPOINTS.md](file:///Users/isacancabuk/ticketmasteruk/API_ENDPOINTS.md)**: Catalog of all external and regional API endpoints, methods, headers, and payloads used by each scraper, manifest fetcher, and utility in the application.
