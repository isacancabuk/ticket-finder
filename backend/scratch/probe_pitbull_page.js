import "dotenv/config";
import axios from "axios";
import fs from "fs";

const url = "https://www.ticketmaster.it/biglietti/pitbull-casalecchio-di-reno/event/iteoqn34abh2";

async function main() {
  console.log("Fetching Pitbull page:", url);
  try {
    const res = await axios.get(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        "Accept-Language": "it-IT,it;q=0.9,en-US;q=0.8,en;q=0.7",
        Cookie: process.env.TM_IT_COOKIE || ""
      }
    });

    const html = res.data;
    console.log("HTML length:", html.length);

    fs.writeFileSync("scratch/pitbull.html", html);
    console.log("Wrote HTML to scratch/pitbull.html");

    // Search for event-schedules or best-seats
    const bsIdx = html.indexOf("best-seats");
    if (bsIdx !== -1) {
      console.log("best-seats found context:", html.slice(bsIdx - 100, bsIdx + 100));
    } else {
      console.log("best-seats NOT found.");
    }

    const esIdx = html.indexOf("event-schedules");
    if (esIdx !== -1) {
      console.log("event-schedules found context:", html.slice(esIdx - 100, esIdx + 100));
    } else {
      console.log("event-schedules NOT found.");
    }
  } catch (err) {
    console.error("Error:", err.message);
  }
}

main();
