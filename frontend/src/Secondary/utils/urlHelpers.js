/**
 * Convert any Viagogo event URL (viagogo.nl, viagogo.com, /E-xxx)
 * into a direct, unblocked stubhub.com event link.
 *
 * @param {string} url - Original URL stored in DB (e.g. https://www.viagogo.nl/.../E-160790811?quantity=2)
 * @param {number|string|null} quantity - Desired ticket quantity
 * @returns {string} stubhub.com redirect URL
 */
export function toStubhubRedirectUrl(url, quantity = null) {
  if (!url || typeof url !== "string") return url;

  // If already a stubhub.com URL, just ensure quantity if provided
  if (url.includes("stubhub.com")) {
    if (quantity && !url.includes("quantity=")) {
      const joinChar = url.includes("?") ? "&" : "?";
      return `${url}${joinChar}quantity=${quantity}`;
    }
    return url;
  }

  // Extract numeric event ID (e.g. E-160790811 or /event/160790811)
  const m = url.match(/E-(\d+)/i) || url.match(/\/event\/(\d+)/i);
  if (m && m[1]) {
    let targetQty = quantity;
    if (!targetQty) {
      try {
        const u = new URL(url, "https://www.viagogo.nl");
        targetQty = u.searchParams.get("quantity");
      } catch {}
    }
    const qParam = targetQty ? `?quantity=${targetQty}` : "";
    return `https://www.stubhub.com/event/${m[1]}${qParam}`;
  }

  return url;
}
