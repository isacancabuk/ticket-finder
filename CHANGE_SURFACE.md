# CHANGE SURFACE

Use this guide to know exactly which files to edit when making common changes to the application.

---

## 1. Adding a new query input field or database attribute

### Primary Queries:
- **`backend/prisma/schema.prisma`**: Add the field to the `Query` model. Run `npx prisma db push`.
- **`backend/src/routes/query.routes.js`**: Parse the field from `req.body` in `POST /` and `PATCH /:id`. Add validation/conversion logic.
- **`frontend/src/App.jsx`**: Add to `rootAction` payload mappings (`intent === "create"` / `intent === "edit"`).
- **`frontend/src/Primary/PrimaryHeader.jsx`**: Add the visual input control to the header form layout.
- **`frontend/src/Primary/PrimaryCard.jsx`**: Add visual presentation or inline-editable controls on cards.
- **`frontend/src/Primary/PrimaryQueryModal.jsx`**: Add field editing controls inside the details modal.

### Secondary Queries:
- **`backend/prisma/schema.prisma`**: Add the field to `SecondaryQuery` or `SecondaryEvent`. Run `npx prisma db push`.
- **`backend/src/routes/secondary.routes.js`**: Parse and update field in `POST /queries` or `PATCH /:id`.
- **`frontend/src/Secondary/SecondaryHeader.jsx`**: Add input controls or event search params.
- **`frontend/src/Secondary/SecondaryCard.jsx`**: Add field rendering (e.g. site prices, flags, status).
- **`frontend/src/Secondary/SecondaryQueryModal.jsx`**: Add field controls inside the secondary modal.

---

## 2. Changing Prisma schema / database fields
- **`backend/prisma/schema.prisma`**: Make schema modifications (`Query`, `SecondaryQuery`, `CheckResult`, `SecondaryCheckResult`, `SecondaryEvent`).
- **Action**: Run `npx prisma db push` or `npx prisma migrate dev` directly after doing this. Restart the Node process.

---

## 3. Changing UI Layouts, Cards, Modals, or Filter Bars

### Primary UI:
- **`frontend/src/Primary/PrimaryCard.jsx` & `frontend/src/Shared/Card.module.css`**: Modify primary cards, profit/loss pills, GOGO/Tix badges, placesCount capsule, priority dot editor, click-to-copy note alerts.
- **`frontend/src/Primary/PrimaryQueryModal.jsx` & `PrimaryQueryModal.module.css`**: Modify log tables, details forms, and the "BKP/Bilet Trendi" sparkline chart.
- **`frontend/src/Primary/PrimaryFilterBar.jsx` & `frontend/src/Shared/FilterBar.module.css`**: Modify search bar, status filters, country dropdowns, ticket count range badges (`0`, `1-50`, `50-100`, `100-500`, `500+`), or reset triggers.

### Secondary UI:
- **`frontend/src/Secondary/SecondaryCard.jsx`**: Modify secondary cards, `eventCountry` flag icons, Viagogo/StubHub per-site price pills, best site highlight, and priority dots.
- **`frontend/src/Secondary/SecondaryHeader.jsx`**: Modify secondary event search, section picker, orderNo matching, and form submission.
- **`frontend/src/Secondary/SecondaryFilterBar.jsx`**: Modify secondary search by Order No / Event Name, Date sort, Profit sort, Country filter (`eventCountry`), Sales site filter (`salesSite`), Ticket count range filter (`placesCount`), or Status filters.
- **`frontend/src/Secondary/SecondaryQueryModal.jsx`**: Modify secondary details modal and check logs.

---

## 4. Changing Status Logic
- **Backend Enums**: `backend/prisma/schema.prisma` inside `QueryStatus`.
- **Primary Queue Logic**: `backend/src/primary/services/getNextQueryToRun.js`.
- **Secondary Queue Logic**: `backend/src/secondary/scheduler/getNextSecondaryQuery.js`.
- **UI Mapping**: `frontend/src/Primary/PrimaryMain.jsx` (`getDisplayStatus`), `frontend/src/Primary/PrimaryCard.jsx`, and `frontend/src/Secondary/SecondaryCard.jsx`.

---

## 5. Changing Availability Checking, Seating Counts & Scraping Logic

### Primary Scrapers & Services:
- **`backend/src/primary/fetchers/fetch-*.js`**: Modify scraping logic (FR, DE, ES, UK, MX, FIFA, HU, IT, ANDRE, STDEFRANCE). **⚠️ All fetchers MUST comply with [FETCHER_CONTRACT.md](file:///Users/isacancabuk/ticketmasteruk/FETCHER_CONTRACT.md).**
- **`backend/src/primary/services/evaluateAvailability.js`**: In-memory evaluation module for EU map-based availability.
- **`backend/src/primary/services/runQueryGroup.js`**: Grouped execution service for EU map-based domains.
- **`backend/src/primary/services/runQuery.js`**: Single query execution pipeline.
- **`backend/src/primary/services/priceMapFetcher.js`**: Extracts `__NEXT_DATA__` JSON price structures.

### Secondary Scrapers & Services:
- **`backend/src/secondary/fetch/fetchViagogoAvailability.js`**: Viagogo quantity page scraper (`index-data` script tags). Calculates total group price (`perTicketPrice × quantity`).
- **`backend/src/secondary/fetch/fetchStubhubAvailability.js`**: StubHub Inventory API scraper (bundled pricing & splitVectors). Calculates total group price (`perTicketPrice × minSeats`).
- **`backend/src/secondary/search/viagogoSearch.js` & `stubhubSearch.js`**: Event search engines extracting event IDs and `eventCountry`.
- **`backend/src/secondary/scheduler/runSecondaryQuery.js`**: Runs site fetchers, executes `computeBestPrice()`, and updates `SecondaryQuery` & `SecondaryCheckResult`.

---

## 5a. Managing Schedulers, Priority Scoring & CLI Launcher
- **`backend/src/primary/services/getNextQueryToRun.js`**: Quadratic priority scoring formula (`1 + priority²`), candidate pool size, per-lane selectors.
- **`backend/src/primary/scheduler/startScheduler.js`**: Primary check loop implementation (EU domain grouping, FR séance grouping).
- **`backend/src/secondary/scheduler/startSecondaryScheduler.js`**: Secondary tick loops for Viagogo and StubHub.
- **`backend/start.js`**: Interactive 3-level CLI menu launcher (Category → Type → Specific Mode).

---

## 5b. Managing Cookie Harvester Daemons & Providers
- **`backend/src/primary/fetchers/*-harvester.js`**: Puppeteer browser automation scripts for FR, FIFA, FIFA Shop, Stade de France, TicketOne, and Shop IT.
- **`backend/src/primary/utils/*Provider.js`**: Session managers for HU, TicketOne, Shop IT, and FR.
- **`backend/src/secondary/shared/stubhubCookieStore.js`**: Hawk headers and persistent session cookies for StubHub.

---

## 6. Changing Telegram Notifications
- **`backend/src/primary/services/buildTelegramMessage.js`**: Formatting logic for Turkish Telegram messages.
- **`backend/src/primary/services/buildNotificationDecision.js`**: Notification trigger decision rules.

---

## 7. Changing Section Picker UI, APIs, or Sorting
- **`backend/src/shared/classifyManifestSection.js`**: Section classification priority tiers.
- **`backend/src/routes/query.routes.js` & `backend/src/primary/manifests/`**: Primary section manifest endpoints and scripters.
- **`backend/src/routes/secondary.routes.js` & `backend/src/secondary/manifest/`**: Secondary section manifest endpoints.
- **`frontend/src/Shared/SectionPicker.jsx`**: Shared section picker modal component.

---

## 8. Modifying Theme, Dark/Light Mode, or Shared Controls
- **`frontend/src/ThemeContext.jsx`**: Theme state, system preference listeners (`matchMedia`), localStorage syncing.
- **`frontend/src/Shared/ThemeToggle.jsx`**: Dark/light mode switcher UI.
- **`frontend/src/Shared/PageNavToggle.jsx`**: Switcher toggling between Primary and Secondary pages.
- **`frontend/src/Shared/AdminToggle.jsx`**: Admin login dialog trigger.
- **`frontend/src/index.css`**: Global CSS variables, theme tokens, status colors, and transitions.

---

## 9. Managing Currency & FX Operations
- **`backend/src/shared/fxService.js`**: Frankfurter API integration and 24-hour in-memory cache. Shared across Primary and Secondary.
- **`backend/src/primary/utils/currencyConfig.js`**: ISO currency codes, symbols, and domain mappings.
- **`backend/src/primary/utils/enrichQueryResponse.js`**: Primary FX profit/loss enrichment.
