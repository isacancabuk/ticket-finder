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

  console.log("Fetching global mapping...");
  const res = await axios.get(mappingUrl, { headers: apiHeaders });
  const data = res.data;

  console.log("Mapping keys:", Object.keys(data));
  
  // Search for 18057 anywhere in the mapping JSON
  const jsonStr = JSON.stringify(data);
  const index = jsonStr.indexOf("18057");
  console.log("Found 18057 in mapping JSON?", index !== -1);
  if (index !== -1) {
    console.log("Snippet around 18057:", jsonStr.substring(Math.max(0, index - 200), index + 200));
  }
}

main().catch(console.error);
