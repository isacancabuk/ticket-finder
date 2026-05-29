import "dotenv/config";
import axios from "axios";

const TM_IT_COOKIE = process.env.TM_IT_COOKIE || "";

const headersIT = {
  "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8",
  "Accept-Language": "it-IT,it;q=0.9,en-US;q=0.8,en;q=0.7",
  Cookie: TM_IT_COOKIE,
};

async function test() {
  const url = "https://www.ticketmaster.it/biglietti/the-strokes-reality-awaits-casalecchio-di-reno-17-10-2026/event/fhypypo0vh9s";
  console.log(`Fetching HTML from: ${url}`);
  try {
    const res = await axios.get(url, { headers: headersIT });
    console.log(`Status: ${res.status}`);
    const html = res.data;
    console.log(`HTML Length: ${html.length}`);
    
    // Look for best-seats or event-schedules or map or any other event ID
    const matches = html.match(/event-schedules\/([a-zA-Z0-9]+)/g);
    console.log("event-schedules matches:", matches);

    const matches2 = html.match(/idmanif/g);
    console.log("idmanif matches count:", matches2 ? matches2.length : 0);

    const matches3 = html.match(/\"id\"/g);
    console.log("id matches count:", matches3 ? matches3.length : 0);

    // Let's write the first 5000 chars and some keyword segments to see what's on the page
    console.log("\nSearching for fhypypo0vh9s in HTML:");
    const index = html.indexOf("fhypypo0vh9s");
    if (index !== -1) {
      console.log(`Found! Context: ${html.slice(index - 100, index + 200)}`);
    } else {
      console.log("fhypypo0vh9s NOT found in HTML content!");
    }

    // Let's search for "event-schedules" or "biglietti-web"
    const indexWeb = html.indexOf("biglietti-web");
    if (indexWeb !== -1) {
      console.log(`Found biglietti-web! Context: ${html.slice(indexWeb - 100, indexWeb + 200)}`);
    }

    const indexSched = html.indexOf("event-schedules");
    if (indexSched !== -1) {
      console.log(`Found event-schedules! Context: ${html.slice(indexSched - 100, indexSched + 200)}`);
    }

    // Let's search for "seance" or "manifestation" or "event"
    const indexEvent = html.indexOf("eventId");
    if (indexEvent !== -1) {
      console.log(`Found eventId! Context: ${html.slice(indexEvent - 100, indexEvent + 200)}`);
    }

    // Let's print all script tags with JSON or variables
    const scriptRegex = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
    let match;
    let count = 0;
    while ((match = scriptRegex.exec(html)) !== null) {
      const content = match[1];
      if (content.includes("event-schedules") || content.includes("eventId") || content.includes("config")) {
        console.log(`\nScript ${count++} contains keywords:`);
        console.log(content.trim().slice(0, 1000));
      }
    }
  } catch (err) {
    console.error(err.message);
    if (err.response) {
      console.error(err.response.status);
      console.error(err.response.data.slice(0, 1000));
    }
  }
}

test().catch(console.error);
