import axios from "axios";

const TM_FR_COOKIE = process.env.TM_FR_COOKIE || "";

const headers = {
  "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  "Accept": "application/json, text/plain, */*",
  "Accept-Language": "fr-FR,fr;q=0.9,en-US;q=0.8,en;q=0.7",
  "Referer": "https://www.ticketmaster.fr/fr/manifestation/tayc-billet/idmanif/659191",
  "Cookie": TM_FR_COOKIE,
};

const url = "https://www.ticketmaster.fr/api/seances";

const payloads = [
  { idmanif: 659191 },
  { idManif: 659191 },
  { id_manif: 659191 },
  { eventId: 659191 },
  { id: 659191 },
  { manifestationId: 659191 }
];

async function probe() {
  for (const p of payloads) {
    try {
      console.log("POST JSON (Number):", JSON.stringify(p));
      const res = await axios.post(url, p, { headers, timeout: 5000 });
      console.log("SUCCESS:", JSON.stringify(res.data).slice(0, 500));
      return;
    } catch (err) {
      console.log("FAILED:", err.response ? `${err.response.status} - ${JSON.stringify(err.response.data)}` : err.message);
    }
  }
}

probe();
