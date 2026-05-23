import axios from "axios";
import fs from "fs";

const TM_FR_COOKIE = process.env.TM_FR_COOKIE || "";

const headers = {
  "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  "Accept": "application/json, text/plain, */*",
  "Accept-Language": "fr-FR,fr;q=0.9,en-US;q=0.8,en;q=0.7",
  "Referer": "https://www.ticketmaster.fr/fr/manifestation/tayc-billet/idmanif/659191",
  "Cookie": TM_FR_COOKIE,
};

const url = "https://www.ticketmaster.fr/api/grille-tarifaire/manifestation/idmanif/659191/seance/idseance/4337720/78768?codLang=FR&codCoMod=WEB";

async function run() {
  try {
    const res = await axios.get(url, { headers });
    fs.writeFileSync("infoCategories.json", JSON.stringify(res.data.infoCategories, null, 2));
    console.log("Successfully wrote infoCategories to infoCategories.json!");
  } catch (err) {
    console.error("Failed:", err.message);
  }
}

run();
