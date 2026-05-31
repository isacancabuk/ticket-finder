import "dotenv/config";
import axios from "axios";
import fs from "fs";

const url = "https://www.ticketmaster.it/biglietti/elodie-casalecchio-di-reno-22-05-2027/event/99y94jbok7iu?language=en-us";

async function main() {
  console.log("Fetching:", url);
  try {
    const res = await axios.get(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        "Accept-Language": "it-IT,it;q=0.9,en-US;q=0.8,en;q=0.7",
        Cookie: process.env.TM_IT_COOKIE || ""
      }
    });

    console.log("Status:", res.status);
    const html = res.data;
    console.log("HTML length:", html.length);

    fs.writeFileSync("scratch/elodie.html", html);
    console.log("Wrote HTML to scratch/elodie.html");

    // Search for shop.ticketmaster.it
    const shopMatches = html.match(/shop\.ticketmaster\.it[^\s"\']*/g);
    console.log("shop.ticketmaster.it matches:", shopMatches);

    // Search for idProduct, idPerformance, idmanif, performance, product
    const keys = ["idProduct", "idPerformance", "idmanif", "idPerformanceSel", "idVenueSchemaView", "mapHandler"];
    for (const key of keys) {
      const idx = html.indexOf(key);
      if (idx !== -1) {
        console.log(`Found "${key}" context:`, html.slice(idx - 50, idx + 150));
      } else {
        console.log(`"${key}" not found.`);
      }
    }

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
    
    // Search for __NEXT_DATA__
    const nextIdx = html.indexOf("__NEXT_DATA__");
    if (nextIdx !== -1) {
      console.log("__NEXT_DATA__ found! Context:");
      console.log(html.slice(nextIdx - 20, nextIdx + 2000));
    }

  } catch (err) {
    console.error("Error:", err.message);
  }
}

main();
