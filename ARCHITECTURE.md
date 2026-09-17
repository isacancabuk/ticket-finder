# ARCHITECTURE

This document describes the high-level architecture and data flow of the Ticket Availability Checker system.

> [!NOTE]
> For a detailed catalog of external API endpoints and URL patterns mapped by region/scraped site, refer to the [API Endpoints Map](file:///Users/isacancabuk/ticketmasteruk/API_ENDPOINTS.md) document.

## Architecture Overview

The system is designed with a modular **Primary / Secondary / Shared** architecture across both frontend and backend:

```
                          ┌──────────────────────────┐
                          │   Frontend SPA (React)   │
                          │   / (PrimaryLayout)      │
                          │   /secondary (SecLayout) │
                          └─────────────┬────────────┘
                                        │ REST API
                          ┌─────────────▼────────────┐
                          │   Backend Server (Express)│
                          │   src/index.js           │
                          └──────┬────────────┬──────┘
                                 │            │
              ┌──────────────────┴──┐      ┌──┴──────────────────┐
              │ primary/ (Primary)  │      │ secondary/ (Sec)    │
              │ - fetchers/         │      │ - fetch/            │
              │ - manifests/        │      │ - manifest/         │
              │ - services/         │      │ - search/           │
              │ - scheduler/        │      │ - scheduler/        │
              │ - utils/            │      │ - shared/           │
              └──────────┬──────────┘      └──────────┬──────────┘
                         │                            │
                         └──────────────┬─────────────┘
                                        │
                               ┌────────┴────────┐
                               │ shared/         │
                               │ - fxService.js  │
                               │ - classify...js │
                               └─────────────────┘
```

---

## Frontend / Backend Flow (Data Flow)

1. **Frontend State & Routing:** React acts primarily as a view layer rendering data fetched by `react-router-dom` loaders.
   - `/` renders `PrimaryLayout` (Primary ticket check management).
   - `/secondary` renders `SecondaryLayout` (Secondary marketplace check management).
   - `PageNavToggle` provides single-click navigation between Primary and Secondary views.
2. **API Communication:** `frontend/src/api.js` encapsulates `fetch` requests, communicating with Express REST endpoints (`query.routes.js` for primary, `secondary.routes.js` for secondary).
3. **Backend Processing:** Express handles requests, interacts with PostgreSQL via Prisma ORM (`prisma.js`), and returns JSON to update UI states.

---

## Primary Query Lifecycle

A primary `Query` represents a user's intent to watch an event on primary ticket platforms (Ticketmaster, FIFA, TicketOne, Funcode, etc.).

1. **Creation:** User submits a Ticketmaster or provider URL + optional section + price constraints.
   - Initial status: `FINDING`. Total statuses: `FINDING`, `FOUND`, `STOPPED`, `PURCHASED`, `ERROR`.
   - The backend uses `parseTicketmasterUrl.js` to parse domain, event ID, and provider site.
2. **Checking Loop:** The query is picked up by `startScheduler.js` via `getNextQueryToRun.js` and executed via `runQuery()` or `runQueryGroup()`.
3. **Evaluation:** Status updates based on availability and price limits:
   - Match found ≤ `maxPrice`: `FOUND`, `isAvailable=true`, `priceExceeded=false`.
   - Match found > `maxPrice`: `FINDING`, `isAvailable=true`, `priceExceeded=true` (Frontend maps to `FİYAT AŞILDI`).
   - Nothing found: `FINDING`, `isAvailable=false`.
   - Scraping failed: `ERROR` (retains previous match state to avoid false alert spam).
4. **Logging:** Result appended to `CheckResult`.

---

## 🔄 Secondary Market System Architecture

The Secondary market system tracks reseller marketplaces (**Viagogo** and **StubHub**) on a **single card per `orderNo`** model.

### Key Secondary Principles

1. **Single Card, Multi-Site (`orderNo` Matching):**
   - Submitting an event URL updates or creates a single `SecondaryQuery` record by `orderNo`.
   - Viagogo URL and section are stored in `eventUrl` and `section`.
   - StubHub URL and section are stored in `stubhubEventUrl` and `stubhubSection`.
   - If a user adds a StubHub URL for an existing `orderNo`, the record is updated in place, enabling side-by-side site price tracking on a single UI card.

2. **Independent Schedulers:**
   - `startSecondaryScheduler("viagogo", 15000)` checks queries having a non-null `eventUrl`.
   - `startSecondaryScheduler("stubhub", 15000)` checks queries having a non-null `stubhubEventUrl`.
   - Schedulers execute in parallel without blocking each other.

3. **Total Group Price Calculation:**
   - Reseller APIs (Viagogo index-data script, StubHub Inventory API) return per-ticket prices.
   - Secondary fetchers (`fetchViagogoAvailability.js`, `fetchStubhubAvailability.js`) multiply the per-ticket price by the required quantity (`minSeats`) to calculate `totalPrice` in EUR cents.
   - `foundPrice`, `viagogoPrice`, `stubhubPrice`, and `maxPrice` evaluations operate strictly on this **total group cost** in EUR.

4. **Best Price Combination:**
   - `runSecondaryQuery.js` calls `computeBestPrice()`, comparing `viagogoPrice` and `stubhubPrice` to write the overall minimum price to `foundPrice` and the winning site key to `bestSite`.

5. **Country Metadata (`eventCountry`):**
   - During event search (`viagogoSearch.js`, `stubhubSearch.js`), the country name (e.g. "Switzerland", "Poland", "Türkiye") is extracted and stored in `SecondaryQuery` and `SecondaryEvent`.
   - Displayed as flag icons on secondary cards and enables country-based dashboard filtering.

---

## The Pricing Concepts

- **Found Ticket Price (`foundPrice`):** The actual dynamic cost of the ticket (or total group cost for secondary). Evaluated in native currency or EUR cents.
- **Max Price (`maxPrice`):** Operational constraint used by scrapers. Evaluated natively without FX.
- **Sale Price (`salePrice`):** Intended resale value inputted by the user.
- **Sale Price Currency (`salePriceCurrency`):** Explicitly stores currency of resale (EUR, GBP, USD, etc.). Secondary UI defaults/enforces EUR layout.
- **GOGO / Tix Price (`gogoPrice`, `tixPrice`):** Reference prices for Primary benchmark comparison.
- **Profit/Loss:** Derived before UI render or Telegram dispatch: `salePrice - FX(foundPrice)`.

---

## Scheduler & CLI Launcher (`start.js`)

- Backend startup via `npm run dev` triggers `start.js`, which presents a **3-level interactive CLI menu**:
  - **Level 1 (Category):** Tüm Sistem (All) / Primary / Secondary
  - **Level 2 (Type):** Scheduler / Harvester (for Primary)
  - **Level 3 (Mode):** Specific mode (e.g. `api`, `uk`, `uk_api`, `non_uk`, `de`, `fr`, `fifa`, `viagogo`, `stubhub`, `fifa_cookie`, etc.) with `↩️ Geri` navigation at every level.
- Schedulers avoid overlapping ticks via `isRunning` locks.
- Primary scheduler uses `getNextQueryToRun.js` quadratic priority scoring: `score = seconds × (1 + priority²)`.

---

## Query Grouping Patterns

- **EU Map-based Domains (DE, ES, NL, PL, BE, SE, CH):** `runQueryGroup.js` performs a **single API fetch** per event, evaluating sibling queries in memory via `evaluateAvailability.js`.
- **FR Séance Grouping:** FR queries sharing `eventId + seanceId` are grouped and executed sequentially, reusing `frCache` data (30s TTL).
- **ANDRE (Paylogic) Grouping:** Grouped by `eventId`, first query makes full Paylogic API calls; siblings reuse shared seating data.
- **FIFA / FIFA_SHOP Grouping:** Grouped by `eventId`, sharing harvester session data.

---

## 🍪 Automated Cookie Harvesting & Keep-Alive Daemon

- Isolated browser profiles (`fifa-session-puppeteer`, `fr-session-puppeteer`, `shop-session-puppeteer`, etc.) prevent cookie collision.
- Harvesters (`fr-harvester.js`, `fifa-harvester.js`, `fifa-shop-harvester.js`, `stdefrance-harvester.js`, `ticketone-harvester.js`, `shop-it-harvester.js`) run background browser loops, triggering telemetry keep-alive page reloads.
- Session managers (`huCookieProvider.js`, `ticketoneTokenProvider.js`, `itShopCookieProvider.js`, `stubhubCookieStore.js`) manage token refresh.

---

## 📊 Live Seating Availability Engine (`placesCount`)

- Aggregates absolute stadium-wide available ticket count across all active primary domains and secondary listings.
- Completely decoupled from section or seat count filters.

---

## Telegram Notification Triggers

- Notifications fire on edge state transitions evaluated by `buildNotificationDecision.js`.
- Error retention prevents duplicate alerts during temporary IP blocks.
- Includes profit margin calculations, per-ticket breakdown when `minSeats > 1`, benchmark rates, user notes, and `placesCount`.

---

## 💱 Multi-Currency & FX Architecture

- `fxService.js` (located in `src/shared/`) pulls daily rates from **Frankfurter API** with a 24-hour in-memory cache.
- `enrichQueryResponse.js` (located in `src/primary/utils/`) enriches primary queries with `profitLoss` and `profitLossCurrency` before returning to the frontend.

---

## 🎨 Theme & Appearance System

- Dynamic theme system (`ThemeContext.jsx`) supporting dark and light modes, localStorage persistence, and OS media query sync (`prefers-color-scheme`).
- Global CSS variables declared in `frontend/src/index.css`.
