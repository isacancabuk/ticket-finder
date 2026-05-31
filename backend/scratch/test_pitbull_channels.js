import "dotenv/config";
import axios from "axios";

const TM_IT_COOKIE = process.env.TM_IT_COOKIE || "";

const headersIT = {
  "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  Accept: "application/json, text/plain, */*",
  Referer: "https://www.ticketmaster.it/",
  Origin: "https://www.ticketmaster.it",
  Cookie: TM_IT_COOKIE,
};

async function test() {
  const eventId = "iteoqn34abh2";
  console.log(`Testing Pitbull event with both channels:`);

  const channels = ["ticketmaster", "default"];
  for (const ch of channels) {
    const url = `https://www.ticketmaster.it/biglietti-web/event-schedules/${eventId}/best-seats/it-IT/${ch}`;
    try {
      console.log(`Fetching with channel "${ch}"...`);
      const res = await axios.get(url, { headers: headersIT, timeout: 5000 });
      console.log(`  -> SUCCESS! Status: ${res.status}`);
    } catch (e) {
      console.log(`  -> FAILED! Status: ${e.response?.status || "NO_RESPONSE"}, Msg: ${e.message}`);
    }
  }
}

test();
