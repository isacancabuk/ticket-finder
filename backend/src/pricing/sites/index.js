import * as viagogo from "./viagogo.js";
import * as stubhub from "./stubhub.js";
import * as gigsberg from "./gigsberg.js";
import * as vivid from "./vivid.js";
import * as ticombo from "./ticombo.js";
import * as tixstock from "./tixstock.js";
import * as ticketmaster from "./ticketmaster.js";

/* ======================================================================
 * Site adaptörleri (§6.1, §14). Her biri `fetchListingPrices({ listing, rows, role })`.
 * ====================================================================== */

export const SITE_ADAPTERS = { ticketmaster, viagogo, stubhub, gigsberg, vivid, ticombo, tixstock };

/** Listing'deki link alanı */
export const SITE_URL_FIELD = {
  ticketmaster: "primaryEventUrl",
  viagogo: "viagogoEventUrl",
  stubhub: "stubhubEventUrl",
  gigsberg: "gigsbergEventUrl",
  vivid: "vividEventUrl",
  ticombo: "ticomboEventUrl",
  tixstock: "tixstockEventUrl",
};

/** Listing bu site için pricing işi alır mı (link var; Primary'de yalnızca konser ve desteklenen domain) */
export function siteApplies(listing, site) {
  const url = listing[SITE_URL_FIELD[site]];
  if (!url) return false;
  if (site === "ticketmaster") return listing.eventType === "CONCERT" && ticketmaster.isSupportedPrimaryUrl(url);
  return true;
}
