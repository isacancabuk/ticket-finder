import axios from "axios";

const TM_FR_COOKIE = process.env.TM_FR_COOKIE || "";

const headers = {
  "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  "Accept": "application/json, text/plain, */*",
  "Accept-Language": "fr-FR,fr;q=0.9,en-US;q=0.8,en;q=0.7",
  "Referer": "https://www.ticketmaster.fr/fr/manifestation/tayc-billet/idmanif/659191",
  "Cookie": TM_FR_COOKIE,
};

const idseanc = "4337720";
const partnerId = "78768";
const idmanif = "659191";

async function run() {
  for (let eVal = 0; eVal <= 10; eVal++) {
    try {
      const url = `https://www.ticketmaster.fr/api/ism/donnee-plan-interactif/${idseanc}/${partnerId}/${idmanif}/WEB`;
      const payload = {
        idseanc: idseanc,
        param: JSON.stringify({ e: eVal })
      };
      const res = await axios.post(url, payload, { headers, timeout: 5000 });
      console.log(`eVal = ${eVal} -> status = ${res.status}, body type = ${typeof res.data}, length/keys = ${Array.isArray(res.data) ? res.data.length : JSON.stringify(res.data).length}`);
    } catch (err) {
      console.log(`eVal = ${eVal} -> failed: ${err.message}`);
    }
  }
}

run();
