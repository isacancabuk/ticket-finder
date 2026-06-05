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

  const seatMapUrl = tokens.seatMapHandlerUrl;
  console.log("Fetching dynamic SeatMapHandler from:", seatMapUrl);
  
  const res = await axios.get(seatMapUrl, { headers: activeHeaders });
  
  const blockPlatea = res.data.blocks.find(b => b.name === "PLATEA");
  console.log("Dynamic PLATEA block:");
  console.log(JSON.stringify(blockPlatea, null, 2));
}

main().catch(console.error);
