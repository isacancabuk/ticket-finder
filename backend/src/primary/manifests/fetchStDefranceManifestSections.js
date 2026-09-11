/**
 * Returns categories AND their child blocks for the Stade de France section picker.
 * Categories are shown as group headers, blocks as selectable items underneath.
 *
 * Since we can't make an API call without a valid session, we return a static list
 * of categories AND parse blocks from the HTML page if available.
 * If the harvester is running, we use live availability data.
 *
 * For the section picker, each entry has:
 *   - code: The value to insert into the section input (e.g. "D1" or "Gold")
 *   - name: Display label (e.g. "D1 — Category 1" or "Gold (Catégorie)")
 *
 * @returns {Promise<{ success: boolean, sections?: Array<{code: string, name: string}>, error?: string }>}
 */
export async function fetchStDefranceManifestSections(opts = {}) {
  const productId = opts?.eventId || "10229932878647";

  // Static category list — always available
  const categories = [
    { code: "Gold", name: "🏷️ Gold (Carré Or) — €216" },
    { code: "Category 1", name: "🏷️ Category 1 (Catégorie 1) — €161" },
    { code: "Category 2", name: "🏷️ Category 2 (Catégorie 2) — €106" },
    { code: "Category 3", name: "🏷️ Category 3 (Catégorie 3) — €89.50" },
    { code: "Catégorie 4", name: "🏷️ Catégorie 4 — €73" },
    { code: "Gold Pitch", name: "🏷️ Gold Pitch (Pelouse Or) — €216" },
    { code: "Pitch", name: "🏷️ Pitch (Pelouse) — €150" },
  ];

  // Try to get live block data from availability API via cookies
  let blocks = [];
  try {
    const { readFile } = await import("fs/promises");
    const { gotScraping } = await import("got-scraping");

    const raw = await readFile("stdefrance-cookies.json", "utf-8");
    const allCookies = JSON.parse(raw);
    const cookies = allCookies.stdefrance;

    if (cookies && cookies._harvestedAt && (Date.now() - cookies._harvestedAt < 5 * 60 * 1000)) {
      const cookieString = Object.entries(cookies)
        .filter(([k]) => !k.startsWith("_"))
        .map(([k, v]) => `${k}=${v}`)
        .join("; ");

      // First get performanceId from the page
      const pageUrl = `https://billets.stadefrance.com/selection/event/date?productId=${productId}&lang=en`;
      const pageRes = await gotScraping({
        url: pageUrl,
        headers: {
          Cookie: cookieString,
          "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
          Accept: "text/html",
          "X-Secutix-Host": "billets.stadefrance.com",
        },
        timeout: { request: 10000 },
        maxRedirects: 3,
        followRedirect: true,
      });

      if (pageRes.statusCode === 200) {
        const perfMatch = pageRes.body.match(/<input[^>]*id="performanceId"[^>]*value="(\d+)"/);
        if (perfMatch) {
          const performanceId = perfMatch[1];

          const availUrl =
            `https://billets.stadefrance.com/tnwr/v1/secure/seatmap/availability` +
            `?perfId=${performanceId}&productId=${productId}` +
            `&isSeasonTicketMode=false&advantageId=&withPriceRange=true` +
            `&ppid=&reservationIdx=&crossSellId=&baseOperationIdsString=`;

          const availRes = await gotScraping({
            url: availUrl,
            headers: {
              Cookie: cookieString,
              "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
              Accept: "application/json",
              "X-Secutix-Host": "billets.stadefrance.com",
            },
            timeout: { request: 10000 },
          });

          if (availRes.statusCode === 200) {
            const data = JSON.parse(availRes.body);
            const cats = data.priceRangeCategories || [];

            for (const cat of cats) {
              const catNameEN = cat.name?.en || cat.name?.fr || "";
              const catBlocks = cat.blocks || [];
              const catAreaBlocks = cat.areaBlocksAvailability || {};

              for (const block of catBlocks) {
                const blockName = block.name?.en || block.name?.fr || "";
                if (!blockName) continue;

                const blockId = block.id?.toString();
                const blockAvail = blockId ? catAreaBlocks[blockId] : null;
                const seats = blockAvail?.availability ?? 0;

                blocks.push({
                  code: blockName,
                  name: `${blockName} — ${catNameEN} (${seats} bilet)`,
                });
              }
            }

            console.log(`[SdF Manifest] ✅ Loaded ${blocks.length} blocks from live API`);
          }
        }
      }
    }
  } catch (err) {
    console.log(`[SdF Manifest] ℹ️ Live API unavailable, returning static categories only: ${err.message}`);
  }

  // Combine: categories first, then blocks
  const sections = [...categories, ...blocks];

  return { success: true, sections };
}
