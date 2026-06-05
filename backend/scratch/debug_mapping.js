import axios from "axios";
import { readFile } from "fs/promises";
import path from "path";

const TOKEN_FILE = path.resolve("ticketone-tokens/ticketone-token-20140535.json");

async function main() {
  const fileContent = await readFile(TOKEN_FILE, "utf-8");
  const { tokens } = JSON.parse(fileContent);
  const { seatmapOptions, userAgent } = tokens;

  const activeHeaders = {
    "User-Agent": userAgent,
    Accept: "application/json, text/plain, */*",
    Referer: tokens.eventUrl,
    Origin: "https://www.ticketone.it",
  };

  const resolveUrl = (url, server) =>
    url.startsWith("http") ? url : `${server}${url}`;
  const mappingUrl = resolveUrl(seatmapOptions.mappingUrl, seatmapOptions.server);

  console.log("Fetching mapping from:", mappingUrl);
  const res = await axios.get(mappingUrl, { headers: activeHeaders });
  
  console.log("Keys of mappingData:", Object.keys(res.data));
  console.log("Price categories:", JSON.stringify(res.data.priceCategories, null, 2));
  console.log("Sample seat (first 3):", JSON.stringify(res.data.seats.slice(0, 3), null, 2));
}

main().catch(console.error);
