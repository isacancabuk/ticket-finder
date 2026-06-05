import { getTicketOneTokens } from "../src/utils/ticketoneTokenProvider.js";
import axios from "axios";

const EVENT_URL = "https://www.ticketone.it/event/eros-ramazzotti-una-storia-importante-world-tour-stadio-olimpico-20140535/";

async function main() {
  const tokens = await getTicketOneTokens(EVENT_URL);
  const { seatmapOptions, userAgent } = tokens;

  const apiHeaders = {
    "User-Agent": userAgent,
    Accept: "application/json, text/plain, */*",
    Referer: EVENT_URL,
    Origin: "https://www.ticketone.it",
  };

  const resolveUrl = (url, server) =>
    url.startsWith("http") ? url : `${server}${url}`;
  const mappingUrl = resolveUrl(seatmapOptions.mappingUrl, seatmapOptions.server);
  const mappingRes = await axios.get(mappingUrl, { headers: apiHeaders });
  const mappingData = mappingRes.data;

  console.log("=== mappingData.priceCategories ===");
  console.log(JSON.stringify(mappingData.priceCategories, null, 2));
}

main().catch(console.error);
