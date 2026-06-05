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
  const availabilityUrl = resolveUrl(seatmapOptions.availabilityUrl, seatmapOptions.server);
  const availRes = await axios.get(availabilityUrl, { headers: apiHeaders });
  
  const availSeats = availRes.data.seats;
  console.log(`Total availability entries: ${availSeats.length}`);
  
  const statusCounts = {};
  for (const entry of availSeats) {
    const status = entry[1];
    statusCounts[status] = (statusCounts[status] || 0) + 1;
  }
  
  console.log("Status value counts:");
  console.log(statusCounts);
}

main().catch(console.error);
