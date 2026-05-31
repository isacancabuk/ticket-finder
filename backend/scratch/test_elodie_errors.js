import "dotenv/config";
import axios from "axios";

async function run() {
  const locales = ['it-IT', 'en-US', 'it', 'en'];
  const channels = ['ticketmaster', 'resale', 'partner', 'partner-02', 'partner2', 'partner-01'];
  
  console.log("Checking errors for Elodie event schedule endpoint...");
  
  // Try one check first
  const testUrl = "https://www.ticketmaster.it/biglietti-web/event-schedules/99y94jbok7iu/best-seats/it-IT/ticketmaster";
  try {
    const res = await axios.get(testUrl, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        "Cookie": process.env.TM_IT_COOKIE || ""
      }
    });
    console.log(`Test URL ${testUrl} succeeded with status ${res.status}`);
  } catch (e) {
    console.log(`Test URL ${testUrl} failed: Status = ${e.response?.status}, Data =`, e.response?.data);
  }

  // Now, try checking if it works WITHOUT cookie, or if the cookie is expired?
  // Let's also check a known working event like Pitbull "iteoqn34abh2" or Olivia Rodrigo "od0hp0cqsdd9" to see if the cookie is valid!
  const workingUrl = "https://www.ticketmaster.it/biglietti-web/event-schedules/iteoqn34abh2/best-seats/it-IT/ticketmaster";
  try {
    const res = await axios.get(workingUrl, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        "Cookie": process.env.TM_IT_COOKIE || ""
      }
    });
    console.log(`Working URL ${workingUrl} succeeded with status ${res.status}`);
  } catch (e) {
    console.log(`Working URL ${workingUrl} failed: Status = ${e.response?.status}, Data =`, e.response?.data);
  }
}

run();
