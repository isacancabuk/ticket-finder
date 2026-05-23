import "dotenv/config";
import axios from "axios";

const TM_FR_COOKIE = process.env.TM_FR_COOKIE || "";

const headers = {
  "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  "Accept": "application/json, text/plain, */*",
  "Cookie": TM_FR_COOKIE,
};

const idmanif = "634674";
const idseanc = "4162121";
const partnerId = "78768";

async function checkSeats() {
  const planUrl = `https://www.ticketmaster.fr/api/ism/donnee-plan-interactif/${idseanc}/${partnerId}/${idmanif}/WEB?ts=${Date.now()}`;
  const payload = {
    idseanc: idseanc,
    param: JSON.stringify({ e: 2 })
  };
  
  try {
    const res = await axios.post(planUrl, payload, { headers, timeout: 10000 });
    const data = res.data;
    
    console.log("Categories array (data[1]):", JSON.stringify(data[1]));
    console.log("Blocks array (data[2]):", JSON.stringify(data[2]));
    
    const seats = data[3] || [];
    console.log(`Total seats in data[3]: ${seats.length}`);
    
    seats.forEach((s, idx) => {
      console.log(`Seat #${idx + 1}:`, s);
    });
  } catch (err) {
    console.error("Failed:", err.message);
  }
}

checkSeats();
