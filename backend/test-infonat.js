import axios from "axios";

const TM_FR_COOKIE = process.env.TM_FR_COOKIE || "";

const headers = {
  "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  "Accept": "application/json, text/plain, */*",
  "Accept-Language": "fr-FR,fr;q=0.9,en-US;q=0.8,en;q=0.7",
  "Referer": "https://www.ticketmaster.fr/fr/manifestation/tayc-billet/idmanif/659191",
  "Cookie": TM_FR_COOKIE,
};

const url = "https://www.ticketmaster.fr/api/infonatclinanifs/manif?idmanif=659191";

async function run() {
  try {
    const res = await axios.get(url, { headers });
    console.log("Status:", res.status);
    console.log(JSON.stringify(res.data, null, 2));
  } catch (err) {
    console.error("Failed:", err.message);
  }
}

run();
