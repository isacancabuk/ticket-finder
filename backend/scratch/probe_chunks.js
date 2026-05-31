import axios from "axios";
import fs from "fs";

const chunks = [
  "https://www.ticketmaster.it/biglietti/_next/static/chunks/fd9d1056-060792baf4eacf2e.js",
  "https://www.ticketmaster.it/biglietti/_next/static/chunks/6390-f31e6b9db230acb2.js",
  "https://www.ticketmaster.it/biglietti/_next/static/chunks/main-app-62127d4a920d57eb.js",
  "https://www.ticketmaster.it/biglietti/_next/static/chunks/3294-aa7129138aaabc19.js"
];

async function main() {
  for (const chunk of chunks) {
    console.log("Fetching:", chunk);
    try {
      const res = await axios.get(chunk, {
        headers: {
          "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        }
      });
      const js = res.data;
      console.log(`Length: ${js.length}`);
      
      const keywords = ["event-schedules", "best-seats", "status", "map"];
      for (const kw of keywords) {
        const regex = new RegExp(kw, "gi");
        const count = (js.match(regex) || []).length;
        if (count > 0) {
          console.log(`  -> Match: "${kw}" found ${count} times`);
          const idx = js.toLowerCase().indexOf(kw.toLowerCase());
          console.log(`     Context:`, js.slice(idx - 100, idx + 150));
        }
      }
    } catch (err) {
      console.error("  Error:", err.message);
    }
  }
}

main();
