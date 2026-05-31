import axios from "axios";
import fs from "fs";

const bundleUrl = "https://www.ticketmaster.it/biglietti/_next/static/chunks/app/%5BeventDescription%5D/event/%5BeventScheduleId%5D/%5B%5B...channel%5D%5D/page-c18331c60de881db.js";

async function main() {
  console.log("Fetching bundle:", bundleUrl);
  try {
    const res = await axios.get(bundleUrl, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        "Accept-Language": "it-IT,it;q=0.9,en-US;q=0.8,en;q=0.7",
      }
    });

    const js = res.data;
    console.log("Bundle fetched. Length:", js.length);
    fs.writeFileSync("scratch/bundle.js", js);

    // Let's search for keywords inside the bundle
    const keywords = ["biglietti-web", "event-schedules", "best-seats", "map", "status", "channel"];
    for (const kw of keywords) {
      const regex = new RegExp(kw, "gi");
      const count = (js.match(regex) || []).length;
      console.log(`Keyword "${kw}": matched ${count} times`);
      if (count > 0) {
        const idx = js.toLowerCase().indexOf(kw.toLowerCase());
        console.log(`  Context around first match:`, js.slice(idx - 100, idx + 150));
      }
    }
  } catch (err) {
    console.error("Error:", err.message);
  }
}

main();
