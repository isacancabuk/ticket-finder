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
  const eventId = "99y94jbok7iu";
  console.log(`Testing all endpoints for Elodie: ${eventId}`);

  const endpoints = [
    { name: "best-seats", url: `https://www.ticketmaster.it/biglietti-web/event-schedules/${eventId}/best-seats/it-IT/ticketmaster` },
    { name: "map", url: `https://www.ticketmaster.it/biglietti-web/event-schedules/${eventId}/map/it-IT/ticketmaster` },
    { name: "status", url: `https://www.ticketmaster.it/biglietti-web/event-schedules/${eventId}/map/status/it-IT/ticketmaster` },
    { name: "detail", url: `https://www.ticketmaster.it/biglietti-web/event-schedules/${eventId}/detail/it-IT/ticketmaster` }
  ];

  for (const ep of endpoints) {
    try {
      console.log(`\nFetching ${ep.name} from: ${ep.url}`);
      const res = await axios.get(ep.url, { headers: headersIT, timeout: 10000 });
      console.log(`  -> SUCCESS! Status: ${res.status}`);
      console.log(`  -> Data (truncated): ${JSON.stringify(res.data).slice(0, 300)}`);
    } catch (err) {
      console.log(`  -> FAILED! Status: ${err.response?.status || "NO_RESPONSE"}, Msg: ${err.message}`);
      if (err.response?.data) {
        console.log(`     Response Body:`, JSON.stringify(err.response.data));
      }
    }
  }
}

test();
