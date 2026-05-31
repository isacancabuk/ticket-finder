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

async function testFallback() {
  const eventId = "99y94jbok7iu";
  console.log(`Testing fallback logic on eventId: ${eventId}`);

  let channel = "ticketmaster";
  let bestSeatsRes;
  try {
    const bestSeatsUrl = `https://www.ticketmaster.it/biglietti-web/event-schedules/${eventId}/best-seats/it-IT/${channel}`;
    console.log(`[fetch-it] Fetching best-seats with channel "${channel}"...`);
    bestSeatsRes = await axios.get(bestSeatsUrl, { headers: headersIT, timeout: 15000 });
  } catch (err) {
    if (err.response?.status === 404 && channel === "ticketmaster") {
      console.log(`[fetch-it] Received 404 for best-seats with channel "ticketmaster", retrying with channel "default"...`);
      channel = "default";
      const bestSeatsUrl = `https://www.ticketmaster.it/biglietti-web/event-schedules/${eventId}/best-seats/it-IT/${channel}`;
      bestSeatsRes = await axios.get(bestSeatsUrl, { headers: headersIT, timeout: 15000 });
      console.log(`  -> SUCCESS on retry! Status: ${bestSeatsRes.status}`);
    } else {
      throw err;
    }
  }

  // Delay 3 seconds
  console.log("Delaying 2 seconds...");
  await new Promise(r => setTimeout(r, 2000));

  const mapUrl = `https://www.ticketmaster.it/biglietti-web/event-schedules/${eventId}/map/it-IT/${channel}`;
  console.log(`[fetch-it] Fetching map with channel "${channel}"...`);
  const mapRes = await axios.get(mapUrl, { headers: headersIT, timeout: 15000 });
  console.log(`  -> SUCCESS! Status: ${mapRes.status}`);
}

testFallback().catch(console.error);
