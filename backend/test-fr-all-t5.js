import "dotenv/config";
import axios from "axios";

const TM_FR_COOKIE = process.env.TM_FR_COOKIE || "";

const headers = {
  "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  "Accept": "application/json, text/plain, */*",
  "Accept-Language": "fr-FR,fr;q=0.9,en-US;q=0.8,en;q=0.7",
  "Referer": "https://www.ticketmaster.fr/fr/manifestation/tayc-billet/idmanif/659191",
  "Cookie": TM_FR_COOKIE,
};

async function testAllT5() {
  const idmanif = "659191";
  const partnerId = "78768";
  const idseanc = "4337720";

  console.log("Fetching seat plan data...");
  const planUrl = `https://www.ticketmaster.fr/api/ism/donnee-plan-interactif/${idseanc}/${partnerId}/${idmanif}/WEB?ts=${Date.now()}`;
  const payload = {
    idseanc: idseanc.toString(),
    param: JSON.stringify({ e: 2 })
  };

  const res = await axios.post(planUrl, payload, { headers, timeout: 10000 });
  const seatsData = res.data;

  const categories = seatsData[1] || [];
  const blocks = seatsData[2] || [];
  const seats = seatsData[3] || [];

  console.log(`Total seats in response: ${seats.length}`);
  
  // Filter only block T5
  const t5Seats = seats.filter(s => {
    const blockIdx = parseInt(s[4], 10);
    const block = blocks[blockIdx];
    const blockName = block ? block[2] || block[1] : "";
    return blockName === "T5";
  });

  console.log(`Total seats in T5 in response: ${t5Seats.length}`);

  // Find Row V specifically
  const rowVSeats = t5Seats.filter(s => s[6] === "V");
  console.log(`Row V has ${rowVSeats.length} seats:`);
  
  rowVSeats.sort((a, b) => parseInt(a[7], 10) - parseInt(b[7], 10));
  rowVSeats.forEach(s => {
    const catIdx = parseInt(s[2], 10);
    const catCode = categories[catIdx] ? categories[catIdx][0] : "UNK";
    const isAvailable = s[9] === "1";
    console.log(`  Seat: ${s[7]}, Cat: ${catCode}, Available (s[9]==="1"): ${isAvailable}, Raw: [${s.join(", ")}]`);
  });
}

testAllT5();
