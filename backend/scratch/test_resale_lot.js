import axios from "axios";
import "dotenv/config";

import fs from "fs";

let TM_FR_COOKIE = "";
let userAgent = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/148.0.0.0 Safari/537.36";
try {
  const raw = fs.readFileSync("fr-cookies.json", "utf-8");
  const parsed = JSON.parse(raw);
  TM_FR_COOKIE = parsed.cookieString;
  userAgent = parsed.userAgent || userAgent;
  console.log("Loaded harvested FR cookies dynamically!");
} catch (e) {
  console.warn("Failed to load fr-cookies.json, fallback to .env:", e.message);
  TM_FR_COOKIE = process.env.TM_FR_COOKIE || "";
}

const headers = {
  "User-Agent": userAgent,
  Accept: "application/json, text/plain, */*",
  "Accept-Language": "fr-FR,fr;q=0.9,en-US;q=0.8,en;q=0.7",
  Referer: "https://www.ticketmaster.fr/",
  Cookie: TM_FR_COOKIE,
};

async function test() {
  const idmanif = "646610";
  const idseanc = "476906"; // Let's guess or check seances
  const partnerId = "78768";
  
  // Let's first fetch seances to find the exact active seance ID
  const seancesUrl = `https://www.ticketmaster.fr/api/grille-tarifaire/manifestation/idmanif/${idmanif}/${partnerId}?codLang=FR&codCoMod=WEB`;
  try {
    const sRes = await axios.get(seancesUrl, { headers });
    console.log("Seances:", sRes.data);
    const activeSeance = sRes.data.find(s => s.hasPlacesDispo) || sRes.data[0];
    const targetSeancId = activeSeance.idseanc;
    console.log("Target Seance ID:", targetSeancId);

    const lotUrl = `https://www.ticketmaster.fr/api/seance/lotbilletrevente/manifestation/idmanif/${idmanif}/seance/idseance/${targetSeancId}/${partnerId}`;
    const payload = {
      idseanc: Number(targetSeancId),
      nbrbillets: 1
    };
    const res = await axios.post(lotUrl, payload, { headers });
    console.log("Resale lot API response status:", res.status);
    console.log("Resale lot API response data:", JSON.stringify(res.data, null, 2));
  } catch (err) {
    console.error("Error:", err.message);
    if (err.response) {
      console.error("Details:", err.response.status, err.response.data);
    }
  }
}

test();
