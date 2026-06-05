import axios from "axios";
import { readFile, writeFile } from "fs/promises";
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

  console.log("Fetching mapping...");
  const res = await axios.get(mappingUrl, { headers: activeHeaders });
  
  const mappingData = { ...res.data };
  delete mappingData.seats; // remove huge array
  
  await writeFile(
    "scratch/mapping_structure.json",
    JSON.stringify(mappingData, null, 2),
    "utf-8"
  );
  console.log("Saved mapping structure to scratch/mapping_structure.json");
}

main().catch(console.error);
