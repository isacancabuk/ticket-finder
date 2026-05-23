# CURRENT STATE

This document outlines the partially implemented, fully implemented, and rough edges of the current Ticket Availability Checker.

## Working Features (Implemented Today)

- **Query Creation & Editing:** Users can create queries via the header UI. `section`, `maxPrice`, `description`, `gogoPrice`, and `tixPrice` constraints are fully optional.
- **Section Picker Helper:** A visual "Bölümler" button fetches the manifest for the event URL and provides a dropdown to select one or multiple sections easily, complete with a **search filter**. It shows visually which sections are currently selected in the input.
- **Intelligent Section Sorting:** Manifest sections are intelligently sorted in the picker using `classifyManifestSection.js` to group Floor/Standing/Pista areas first, followed by Premium named zones (VIP, Box, Loge), and lastly standard numeric seating tiers in numerical order.
- **Broad Availability & Multi-Section Mode:** If a user omits the `section`, the scraper scans all available sections blindly. If multiple sections are inputted (comma/space separated), it evaluates all of them.
- **Multiple Configurations:** The system supports creating multiple identical queries (same event, same section) simultaneously without unique constraint blocking.
- **Multi-Domain & FIFA Checks:** Reliable API/HTML based scraping for European Ticketmaster domains (DE, ES, NL, BE, SE, CH, PL), UK, MX (alphanumeric IDs), and FIFA. FIFA integration leverages intelligent request throttling, 15-second minimum intervals, and dynamic cookie refreshes to avoid DataDome 403 Forbidden errors.
- **Dynamic Price Mapping:** European scrapers leverage `priceMapFetcher.js` to extract dynamic event price hierarchies directly from `__NEXT_DATA__` JSON payloads. This provides precise pricing matches for sections.
- **Minimum Seat Logic:** `minSeats` property is actively evaluated by checking group quantities. Multi-seat queries correctly convert and display the single-seat price in EUR.
- **Reseller Benchmarking (GOGO & Tix):** Users can define GOGO (`gogoPrice`) and Tix (`tixPrice`) reference values for queries. These bench prices display on Cards, in modals, and within Telegram alerts.
- **Profit/Loss Notifications:** Fully Turkish-localized Telegram notifications that dynamically calculate and append actual profit/loss logic based on `salePrice`. Shows found section, per-ticket price breakdowns if minSeats > 1, benchmark prices (GOGO/Tix) when set, and any user-provided `description` notes.
- **Duplicate Notification Prevention:** Scrapes that fail with temporary errors retain the previous availability state (`isAvailable`), preventing annoying notification spam when the block lifts.
- **Query Status Pausing & Visibility:** Users can halt queries (`STOPPED`). Tickets explicitly marked as `PURCHASED` accurately transition and remain visibly tracked with final profit details.
- **Queue-Based Ticket Availability:** When ticket prices are missing due to queuing or missing NEXT_DATA, the system accurately flags the ticket as found (using a special `-1` price flag) to prevent ignoring valid tickets, displaying "Price information unavailable" in the UI and Telegram notifications.
- **Dark Mode Support (Theme System):** Full-featured dark/light theme integration via React Context, synced with OS system preferences (`prefers-color-scheme`) and cached in `localStorage`. Transition-smoothed styling is applied globally via Vanilla CSS custom variables.

## Current Query Definition (Fields)

- `url`: The TM page url
- `site`: The explicit provider parsed from the URL (e.g. `TICKETMASTER`)
- `domain`: `DE`, `ES`, or `UK`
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

## Current UI Behavior

- **Dynamic Theme Swapper:** Theme Toggle component mounted at the dashboard header allowing immediate, animated transitions between Dark and Light mode.
- **Card Grid:** Cards automatically filter by derived status strings (Tümü, Bulundu, Fiyat Aşıldı, Aranıyor, vb.). Includes a real-time status summary counter tracking query states.
- **Card Localization:** Sale pricing, found pricing, profit, loss, and benchmark text are completely in Turkish. Displays GOGO and Tix rates as reference pills when they are configured.
- **Filter Bar:** A robust filter bar exists for Order No/Event Name text search, Status, Platform, Country, and Sort Direction (including a profit-based sorting option), complete with a "Temizle" reset button.
- **Log Table:** The modal includes a detailed Logs table. It natively surfaces the `Bulunan Bölüm` (Found Section) in its own column, along with price, latency, and specific error messages.

## Current Pricing & Domain Integrations

The system evaluates availability and user pricing actively:
- `foundPrice` matches are resolved locally by the scraper in that domain's native currency (DE -> EUR, ES -> EUR, UK -> GBP). 
- `maxPrice` constraints are consistently evaluated against `foundPrice` *without* exchange rates. 
- `salePrice` stores its own distinct currency (`salePriceCurrency`).
- The backend actively calls **Frankfurter** (`fxService.js`) to cache ECB daily exchange rates. 
- If `salePriceCurrency` differs from the event's native currency, `enrichQueryResponse.js` (for UI presentation) and `buildTelegramMessage.js` (for notifications) apply async conversions to calculate `Profit = salePrice - FX(foundPrice)`.
- Scrapers utilize `priceMapFetcher` to read active price keys directly from `__NEXT_DATA__`.

## Current Rough Edges / Known Limitations

- **TM Cookie dependency:** There is no automated session rotation for domains that require them. When `.env` cookie strings expire, scrapers might return continuous `401 Unauthorized` or `403 Forbidden` errors.

---

## 🏗️ Future Implementation Goals

The core Multi-Currency/FX infrastructure and visual theme capabilities are completely implemented. What remains:

- **Automated Authentication:** Expand the dynamic cookie generation and session refresh concepts (currently implemented for FIFA via Puppeteer) to other domains to prevent 401s and 403s on standard TM queues.
