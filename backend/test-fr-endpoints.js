import "dotenv/config";
import axios from "axios";
import fs from "fs";
import qs from "qs";

const TM_FR_COOKIE = process.env.TM_FR_COOKIE || "";

if (!TM_FR_COOKIE) {
  console.error("ERROR: TM_FR_COOKIE is not set in .env!");
  process.exit(1);
}

const headers = {
  "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  "Accept": "application/json, text/plain, */*",
  "Accept-Language": "fr-FR,fr;q=0.9,en-US;q=0.8,en;q=0.7",
  "Referer": "https://www.ticketmaster.fr/fr/manifestation/tayc-billet/idmanif/659191",
  "Cookie": TM_FR_COOKIE,
};

const idmanif = "659191";
const partnerId = "78768"; // Standard partner ID for ticketmaster.fr

// Checks if a window of seats is consecutive (all diffs are consistently either 1 or 2)
function isConsecutiveGroup(windowSeats) {
  if (windowSeats.length < 2) return true;
  
  const diffs = [];
  for (let k = 1; k < windowSeats.length; k++) {
    const diff = windowSeats[k].num - windowSeats[k - 1].num;
    diffs.push(diff);
  }
  
  // All diffs must be identical, and must be either 1 or 2
  const firstDiff = diffs[0];
  if (firstDiff !== 1 && firstDiff !== 2) return false;
  
  return diffs.every(d => d === firstDiff);
}

async function testFR() {
  console.log("=== STARTING TICKETMASTER FR TEST FETCH ==");
  console.log("1. Cookie Valid Check...");
  
  let idseanc = null;
  try {
    const seancesUrl = `https://www.ticketmaster.fr/api/grille-tarifaire/manifestation/idmanif/${idmanif}/${partnerId}?codLang=FR&codCoMod=WEB&onlyFirstAvailableByDay=false&tokenRecaptchaGoogle=`;
    console.log(`Fetching seances from: ${seancesUrl}`);
    const res = await axios.get(seancesUrl, { headers, timeout: 10000 });
    
    if (res.status === 200 && Array.isArray(res.data) && res.data.length > 0) {
      console.log("✔ Cookie works! Successfully retrieved séances.");
      const seance = res.data[0];
      idseanc = seance.idseanc;
      console.log(`✔ Séance ID (idseanc) obtained: ${idseanc}`);
      console.log(`  Date: ${seance.dateSeance}, Available: ${seance.hasPlacesDispo}`);
    } else {
      console.error("❌ Failed to get valid séances array.", res.status, res.data);
      return;
    }
  } catch (err) {
    console.error("❌ Cookie/Séance request failed:", err.message);
    if (err.response) {
      console.error("Response:", err.response.status, err.response.data);
    }
    return;
  }

  if (!idseanc) {
    console.error("❌ Could not obtain idseanc.");
    return;
  }

  // 2. Fetch Pricing Grid
  console.log("\n2. Fetching pricing grid...");
  const priceMap = {};
  try {
    const priceUrl = `https://www.ticketmaster.fr/api/grille-tarifaire/ism/${idseanc}/${partnerId}?codCodMod=WEB&codLang=FR`;
    console.log(`Fetching price grid from: ${priceUrl}`);
    const res = await axios.post(priceUrl, {}, { headers, timeout: 10000 });
    
    if (res.status === 200 && Array.isArray(res.data)) {
      console.log(`✔ Successfully fetched price grid. Items count: ${res.data.length}`);
      res.data.forEach(item => {
        if (item.codcatpl && item.mntplace != null) {
          priceMap[item.codcatpl] = item.mntplace;
          console.log(`   Category ${item.codcatpl} (${item.llgcatpl}): ${item.mntplace} ${item.devise}`);
        }
      });
    } else {
      console.warn("⚠ Failed to get pricing grid as expected. Continuing with raw prices...");
    }
  } catch (err) {
    console.error("❌ Price grid request failed:", err.message);
  }

  // 3. Fetch Interactive Map Seats
  console.log("\n3. Fetching Interactive Map Seats...");
  let seatsData = null;
  try {
    const planUrl = `https://www.ticketmaster.fr/api/ism/donnee-plan-interactif/${idseanc}/${partnerId}/${idmanif}/WEB`;
    console.log(`POST to: ${planUrl}`);
    
    const payload = {
      idseanc: idseanc.toString(),
      param: JSON.stringify({ e: 2 })
    };
    
    const res = await axios.post(planUrl, payload, { headers, timeout: 10000 });
    if (res.status === 200 && Array.isArray(res.data)) {
      console.log("✔ Successfully retrieved interactive map plan data!");
      seatsData = res.data;
    } else {
      console.error("❌ Seat plan request failed status:", res.status);
    }
  } catch (err) {
    console.error("❌ Seat plan POST request failed:", err.message);
    if (err.response) {
      console.error("Response details:", err.response.status, err.response.data);
    }
  }

  if (!seatsData) {
    console.log("Retrying with URL-encoded form data...");
    try {
      const planUrl = `https://www.ticketmaster.fr/api/ism/donnee-plan-interactif/${idseanc}/${partnerId}/${idmanif}/WEB`;
      const formPayload = qs.stringify({
        idseanc: idseanc.toString(),
        param: JSON.stringify({ e: 2 })
      });
      
      const res = await axios.post(planUrl, formPayload, {
        headers: {
          ...headers,
          "Content-Type": "application/x-www-form-urlencoded"
        },
        timeout: 10000
      });
      
      if (res.status === 200 && Array.isArray(res.data)) {
        console.log("✔ Successfully retrieved interactive map plan data via form-urlencoded!");
        seatsData = res.data;
      }
    } catch (err) {
      console.error("❌ Form-encoded seat plan retry also failed:", err.message);
      return;
    }
  }

  if (!seatsData) {
    console.error("❌ Could not load seat plan data.");
    return;
  }

  // Parse seats and run check
  console.log("\n4. Analyzing seat availability and adjacent groups...");
  
  const blocks = seatsData[2] || [];
  const seats = seatsData[3] || [];
  
  console.log(`   Blocks count: ${blocks.length}`);
  console.log(`   Total seats count: ${seats.length}`);
  
  // Available seats are where s[9] === "1"
  const availableSeats = seats.filter(s => s[9] === "1");
  console.log(`   Available seats count: ${availableSeats.length}`);
  
  // Let's filter seats by Tribune 1 ("T1")
  // First, find the block index of T1 in blocks array
  let t1BlockIdx = -1;
  blocks.forEach((b, idx) => {
    if (b[1] === "T1" || b[2] === "T1") {
      t1BlockIdx = idx;
    }
  });
  
  console.log(`   Tribune 1 (T1) Block Index: ${t1BlockIdx}`);
  
  // We want to find adjacent 3 seats (minSeats = 3)
  const minSeats = 3;
  
  // Group seats by rowId (s[11])
  const rows = {};
  availableSeats.forEach(s => {
    const rowId = s[11];
    if (!rows[rowId]) {
      rows[rowId] = [];
    }
    rows[rowId].push(s);
  });
  
  console.log(`\n--- Looking for consecutive groups of ${minSeats} seats in any row ---`);
  let foundGroups = 0;
  
  for (const rowId of Object.keys(rows)) {
    const rowSeats = rows[rowId];
    
    // Sort by seat number
    const sorted = rowSeats
      .map(s => ({
        seat: s,
        num: parseInt(s[7], 10)
      }))
      .filter(x => !isNaN(x.num))
      .sort((a, b) => a.num - b.num);
      
    if (sorted.length < minSeats) continue;
    
    // Slide a window of size minSeats through the sorted seats of this row
    for (let i = 0; i <= sorted.length - minSeats; i++) {
      const windowSeats = sorted.slice(i, i + minSeats);
      if (isConsecutiveGroup(windowSeats)) {
        foundGroups++;
        const first = windowSeats[0].seat;
        const blockName = blocks[parseInt(first[4], 10)] ? blocks[parseInt(first[4], 10)][1] : "UNKNOWN";
        const rowName = first[6];
        const seatNumbers = windowSeats.map(w => w.num).join(", ");
        
        // Map seat category to price code
        const catIdx = parseInt(first[2], 10);
        const categoryCode = (seatsData[1] && seatsData[1][catIdx]) ? seatsData[1][catIdx][0] : null;
        const price = categoryCode ? priceMap[categoryCode] : null;
        
        console.log(`✔ Found 3-seat group in block "${blockName}", row "${rowName}": Seats [${seatNumbers}]`);
        console.log(`  Category Code: ${categoryCode || "UNKNOWN"}, Price: ${price ? price + " €" : "Price not found"}`);
      }
    }
  }
  
  console.log(`\nTotal consecutive groups of ${minSeats} found: ${foundGroups}`);
  console.log("=== TICKETMASTER FR TEST COMPLETE ===");
}

testFR();
