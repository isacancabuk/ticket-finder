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

  // If already a stubhub.com URL, ensure quantity and estimatedFees=true
  if (url.includes("stubhub.com")) {
    try {
      const u = new URL(url);
      if (quantity && !u.searchParams.has("quantity")) {
        u.searchParams.set("quantity", String(quantity));
      }
      u.searchParams.set("estimatedFees", "true");
      return u.toString();
    } catch {
      let res = url;
      if (quantity && !res.includes("quantity=")) {
        const joinChar = res.includes("?") ? "&" : "?";
        res += `${joinChar}quantity=${quantity}`;
      }
      if (!res.includes("estimatedFees=")) {
        const joinChar = res.includes("?") ? "&" : "?";
        res += `${joinChar}estimatedFees=true`;
      }
      return res;
    }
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
    const params = new URLSearchParams();
    if (targetQty) {
      params.set("quantity", String(targetQty));
    }
    params.set("estimatedFees", "true");
    return `https://www.stubhub.com/event/${m[1]}?${params.toString()}`;
  }

  return url;
}
