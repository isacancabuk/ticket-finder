import "dotenv/config";
import axios from "axios";

async function run() {
  const locales = ['it-IT', 'en-US', 'it', 'en'];
  const channels = ['ticketmaster', 'resale', 'partner', 'partner-02', 'partner2', 'partner-01'];
  
  console.log("Starting brute force check for Elodie event schedule endpoint...");
  
  for (const loc of locales) {
    for (const ch of channels) {
      const url = `https://www.ticketmaster.it/biglietti-web/event-schedules/99y94jbok7iu/best-seats/${loc}/${ch}`;
      try {
        const res = await axios.get(url, {
          headers: {
            "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
            "Cookie": process.env.TM_IT_COOKIE || ""
          },
          timeout: 5000
        });
        console.log(`SUCCESS! URL: ${url} -> Status: ${res.status}`);
      } catch (e) {
        // console.log(`FAILED! URL: ${url} -> Status: ${e.response?.status}`);
      }
    }
  }
  console.log("Brute force check finished.");
}

run();
