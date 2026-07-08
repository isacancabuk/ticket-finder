# CURRENT STATE

This document outlines the partially implemented, fully implemented, and rough edges of the current Ticket Availability Checker.

> [!NOTE]
> For a detailed catalog of external API endpoints and URL patterns mapped by region/scraped site, refer to the [API Endpoints Map](file:///Users/isacancabuk/ticketmasteruk/API_ENDPOINTS.md) document.

### Working Features (Implemented Today)

- **Query Creation & Editing:** Users can create queries via the header UI. `section`, `maxPrice`, `description`, `gogoPrice`, `tixPrice`, and `priority` constraints are fully optional.
- **Section Picker Helper:** A visual "Bölümler" button fetches the manifest for the event URL and provides a dropdown to select one or multiple sections easily, complete with a **search filter**. It shows visually which sections are currently selected in the input.
- **Intelligent Section Sorting:** Manifest sections are intelligently sorted in the picker using `classifyManifestSection.js` to group Floor/Standing/Pista areas first, followed by Premium named zones (VIP, Box, Loge), and lastly standard numeric seating tiers in numerical order.
- **Broad Availability & Multi-Section Mode:** If a user omits the `section`, the scraper scans all available sections blindly. For EU map-based domains, multi-section queries are evaluated in a single API call via `evaluateAvailability.js`. UK and MX require per-section API calls due to their quickpicks API design. FIFA, FR, TicketOne, Funcode (HU), Andre Rieu, and Ticketmaster IT handle multi-section matching internally.
- **Multiple Configurations:** The system supports creating multiple identical queries (same event, same section) simultaneously without unique constraint blocking.
- **Multi-Domain & FIFA Checks:** Reliable API/HTML based scraping for European Ticketmaster domains (DE, ES, NL, BE, SE, CH, PL), UK, MX (alphanumeric IDs), FIFA, and custom integrations for Hungary (Funcode), TicketOne, Andre Rieu, Ticketmaster IT and Shop Ticketmaster IT. FIFA integration leverages intelligent request throttling, 15-second minimum intervals, and dynamic cookie refreshes to avoid DataDome 403 Forbidden errors.
- **Priority-weighted Scheduling:** Each query has a `priority` field (0-10, default 5). The scheduler uses quadratic scoring: `score = seconds × (1 + priority²)`. Priority 10 queries accumulate score ~3.9× faster than priority 5, resulting in dramatically more frequent checks. Anti-starvation is guaranteed — time always dominates eventually.
- **Query Grouping (EU Domains):** When the scheduler picks an EU map-based query, it detects sibling queries sharing the same `eventId + domain`. `runQueryGroup.js` performs a **single API fetch** and evaluates each query's criteria independently in memory via `evaluateAvailability.js`, eliminating redundant API calls.
- **Query Grouping (FR Séance):** FR queries sharing the same `eventId + seanceId` (or `eventDate` if no séance) are grouped and executed sequentially in one scheduler tick. The `frCache` reuses séance, pricing grid, and interactive seat maps (with a 30-second TTL), completely eliminating redundant heavy API fetches and setTimeout delays across the group.
- **Inline Priority Editing:** Priority can be adjusted directly on cards via a 10-dot color-coded selector (grey 1-3, blue 4-6, amber 7-8, emerald 9-10). Clicking a dot patches the priority via API immediately.
- **Dynamic Price Mapping:** European scrapers leverage `priceMapFetcher.js` to extract dynamic event price hierarchies directly from `__NEXT_DATA__` JSON payloads. This provides precise pricing matches for sections.
- **Minimum Seat Logic:** `minSeats` enforces **consecutive (adjacent) seat** requirements — the system checks for N seats in the same row with sequential positions, not just total available count. See [FETCHER_CONTRACT.md](file:///Users/isacancabuk/ticketmasteruk/FETCHER_CONTRACT.md) for the exact behavioral specification. Multi-seat queries correctly convert and display the single-seat price in EUR.
- **Reseller Benchmarking (GOGO & Tix):** Users can define GOGO (`gogoPrice`) and Tix (`tixPrice`) reference values for queries. These bench prices display on Cards, in modals, and within Telegram alerts.
- **Profit/Loss Notifications:** Fully Turkish-localized Telegram notifications that dynamically calculate and append actual profit/loss logic based on `salePrice`. Shows found section, per-ticket price breakdowns if minSeats > 1, benchmark prices (GOGO/Tix) when set, any user-provided `description` notes, and the stadium-wide available ticket count.
- **Duplicate Notification Prevention:** Scrapes that fail with temporary errors retain the previous availability state (`isAvailable`), preventing annoying notification spam when the block lifts.
- **Query Status Pausing & Visibility:** Users can halt queries (`STOPPED`). Tickets explicitly marked as `PURCHASED` accurately transition and remain visibly tracked with final profit details.
- **Queue-Based Ticket Availability:** When ticket prices are missing due to queuing or missing NEXT_DATA, the system accurately flags the ticket as found (using a special `-1` price flag) to prevent ignoring valid tickets, displaying "Price information unavailable" in the UI and Telegram notifications.
- **Dark Mode Support (Theme System):** Full-featured dark/light theme integration via React Context, synced with OS system preferences (`prefers-color-scheme`) and cached in `localStorage`. Transition-smoothed styling is applied globally via Vanilla CSS custom variables.
- **Automated Cookie Harvesting (FR & FIFA):** Integrated dynamic background cookie refresh systems (`fr-harvester.js`, `fifa-harvester.js`, and `shop-harvester.js`) with isolated storage profiles and automated keep-alive page reloads. The backend automatically aligns its User-Agent headers to match the Puppeteer browser signature. Session and token managers (`huCookieProvider.js`, `ticketoneTokenProvider.js`, and `itShopCookieProvider.js`) keep cookies and API tokens fresh. Nodemon ignores harvester output updates to prevent backend reboot loops.
- **Stadium-wide Ticket Availability counting (`placesCount`):** Aggregates and updates stadium-wide ticket availability on all active domains (FR, BE, CH, DE, ES, NL, PL, SE, UK, MX, FIFA, HU, IT - Ticketmaster & TicketOne, and ANDRE). The count is **completely decoupled** from user active section filters or `minSeats` constraints.
- **Responsive Capsule Badges:** Bilet count badge next to Card logo removes fixed size constraints. For 3-4 digit counts (e.g. `1536`), it stretches into an elegant pill/capsule shape using `minWidth` and padding styles.
- **Description Note Click-to-Copy:** Click-to-copy note/description trigger (`NOT:`) added to query cards. Copying fires clipboard commands, stops modal query logs details popup propagation (`e.stopPropagation()`), and displays a green sliding `"Kopyalandı!"` alert above the text.
- **Form Layout:** Header creation form uses `paddingTop: 40px` for top spacing. The last row (Max Fiyat, GOGO, Tix, Öncelik, İstek Başlat) uses an internal 5-column grid within the 4-column form layout. A `marginTop: 40px` gap separates the form from the filter bar below.
- **Seating Trend Log Charts:** Log details modals have a dedicated "Bilet Trendi" logs tab mapping historical `placesCount` data via a high-performance DB-level raw SQL aggregation endpoint (`/queries/:id/trend`). Features three zoom settings: **Son 24 Saat** (hourly), **Son 7 Gün** (hourly), and **Tüm Zamanlar** (daily). Displays an interactive CSS-only vertical bar sparkline availability chart tracing ticket counts over time with horizontal scrolling. Maps "Bilet Sayısı" in place of "Latency" in check logs tables.
- **Faceted Count Filter Buttons:** Multi-select range groupings (`0`, `1-50 arası`, `50-100 arası`, `100-500 arası`, `500+`) added inside the dashboard filter bar. Operates under a faceted model: range filters narrow down listed cards instantly, but leave matching sibling counts in the same group unaffected, allowing intuitive multi-selection.

## Current Query Definition (Fields)

- `url`: The TM page url
- `site`: The explicit provider parsed from the URL (e.g. `TICKETMASTER`)
- `domain`: `DE`, `ES`, `UK`, `FR`, etc.
- `section`: Target section text (Nullable — null checks all sections, space-separated for multiple).
- `minSeats`: Count of tickets desired.
- `maxPrice`: Ceiling cost (Nullable — null accepts any price). Evaluated strictly in the domain's native currency.
- `salePrice`: What the user intends to sell the ticket for (Nullable).
- `salePriceCurrency`: The explicitly tracked currency (EUR, GBP, USD, etc.) of the salePrice.
- `salesSite`: Optional selection of the target marketplace or resale site, displayed in the UI and Telegram notifications.
- `gogoPrice`: Optional reference price in cents (EUR) for GOGO benchmark comparisons.
- `tixPrice`: Optional reference price in cents (EUR) for Tix benchmark comparisons.
- `orderNo`: User operational identification text.
- `description`: Optional free-text field for query notes visible across the UI and Telegram.
- `priority`: Integer (0-10, default 5). Controls scheduling frequency via quadratic scoring. Higher priority = more frequent checks.
- `placesCount`: Prisma DB field snapshotting the absolute available ticket count.
- `fifaProductId`: Optional Prisma DB field caching the product ID mapped during FIFA scrapes.

## Current UI Behavior

- **Dynamic Theme Swapper:** Theme Toggle component mounted at the dashboard header allowing immediate, animated transitions between Dark and Light mode.
- **Card Grid:** Cards automatically filter by derived status strings (Tümü, Bulundu, Fiyat Aşıldı, Aranıyor, vb.). Includes a real-time status summary counter tracking query states.
- **Card Localization:** Sale pricing, found pricing, profit, loss, and benchmark text are completely in Turkish. Displays GOGO and Tix rates as reference pills when they are configured.
- **Faceted Filter & Range Bar:** Robust filter bar for search tags (Order No/Event Name), Status, Platform, Country, and Sort Toggles (including profit-based sorting), accompanied by dynamic, color-coded, multi-select Ticket Count Range badges (`0`, `1-50`, `50-100`, `100-500`, `500+`) that disable automatically on 0 matches. Incorporates a single-click "Temizle" reset button.
- **Log Table & Trend Tab:** The modal includes a detailed Logs table. It natively surfaces the `Bulunan Bölüm` (Found Section) and `Bilet Sayısı` columns, alongside price, date, and specific error messages. The **"Bilet Trendi"** tab renders the vertical bar sparkline availability chart, supporting hourly/daily zoom levels (**Son 24 Saat**, **Son 7 Gün**, **Tüm Zamanlar**).

## Current Pricing & Domain Integrations

The system evaluates availability and user pricing actively:
- `foundPrice` matches are resolved locally by the scraper in that domain's native currency (DE -> EUR, ES -> EUR, UK -> GBP, HU -> HUF, etc.). 
- `maxPrice` constraints are consistently evaluated against `foundPrice` *without* exchange rates. 
- `salePrice` stores its own distinct currency (`salePriceCurrency`).
- The backend actively calls **Frankfurter** (`fxService.js`) to cache ECB daily exchange rates. 
- If `salePriceCurrency` differs from the event's native currency, `enrichQueryResponse.js` (for UI presentation) and `buildTelegramMessage.js` (for notifications) apply async conversions to calculate `Profit = salePrice - FX(foundPrice)`.
- Scrapers utilize `priceMapFetcher` to read active price keys directly from `__NEXT_DATA__`.

## Current Rough Edges / Known Limitations

- **TM Cookie dependency:** There is no automated session rotation for domains that require them. When `.env` cookie strings expire, scrapers might return continuous `401 Unauthorized` or `403 Forbidden` errors.

---

## 🏗️ Future Implementation Goals

The core Multi-Currency/FX infrastructure, priority scheduling, query grouping, and visual theme capabilities are completely implemented. What remains:

- **Automated Authentication:** Expand the dynamic cookie generation and session refresh concepts (currently implemented for FIFA via Puppeteer) to other domains to prevent 401s and 403s on standard TM queues.
