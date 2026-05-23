import "dotenv/config";
import axios from "axios";

const TM_FR_COOKIE = process.env.TM_FR_COOKIE || "";

if (!TM_FR_COOKIE) {
  console.error("ERROR: TM_FR_COOKIE is not set in .env!");
  process.exit(1);
}

const headers = {
  "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  "Accept": "application/json, text/plain, */*",
  "Accept-Language": "fr-FR,fr;q=0.9,en-US;q=0.8,en;q=0.7",
  "Referer": "https://www.ticketmaster.fr/fr/manifestation/the-weeknd-after-hours-til-dawn-tour-billet/idmanif/634674/idtier/18864121",
  "Cookie": TM_FR_COOKIE,
};

const idmanif = "634674";
const partners = ["78768", "18864121"];

async function probe() {
  console.log("=== STARTING THE WEEKND PROBE (eventId = 634674) ===");
  
  for (const partnerId of partners) {
    console.log(`\n--- PROBING WITH PARTNER ID: ${partnerId} ---`);
    const seancesUrl = `https://www.ticketmaster.fr/api/grille-tarifaire/manifestation/idmanif/${idmanif}/${partnerId}?codLang=FR&codCoMod=WEB&onlyFirstAvailableByDay=false&tokenRecaptchaGoogle=`;
    
    try {
      const res = await axios.get(seancesUrl, { headers, timeout: 10000 });
      console.log(`Séances status: ${res.status}`);
      if (Array.isArray(res.data) && res.data.length > 0) {
        console.log(`✔ Found ${res.data.length} séances!`);
        const seance = res.data[0];
        const idseanc = seance.idseanc;
        console.log(`- Séance ID: ${idseanc}, Date: ${seance.dateSeance}, Available: ${seance.hasPlacesDispo}`);
        
        // Let's probe e:2 interactive plan data
        const planUrl = `https://www.ticketmaster.fr/api/ism/donnee-plan-interactif/${idseanc}/${partnerId}/${idmanif}/WEB?ts=${Date.now()}`;
        const payload = {
          idseanc: idseanc.toString(),
          param: JSON.stringify({ e: 2 })
        };
        
        console.log(`POSTing to plan: ${planUrl}`);
        const planRes = await axios.post(planUrl, payload, { headers, timeout: 10000 });
        console.log(`Plan status: ${planRes.status}`);
        console.log("Is plan array?", Array.isArray(planRes.data));
        if (Array.isArray(planRes.data)) {
          console.log(`- Categories in plan: ${planRes.data[1]?.length || 0}`);
          console.log(`- Blocks in plan: ${planRes.data[2]?.length || 0}`);
          console.log(`- Seats in plan: ${planRes.data[3]?.length || 0}`);
          
          if (planRes.data[3] && planRes.data[3].length > 0) {
            console.log("First seat sample:", JSON.stringify(planRes.data[3][0]));
          }
        } else {
          console.log("Plan response sample (first 200 chars):", JSON.stringify(planRes.data).slice(0, 200));
        }
      } else {
        console.log("Séances response:", res.data);
      }
    } catch (err) {
      console.error(`❌ Probing partner ${partnerId} failed:`, err.message);
      if (err.response) {
        console.error("Details:", err.response.status, JSON.stringify(err.response.data).slice(0, 200));
      }
    }
  }
}

probe();
