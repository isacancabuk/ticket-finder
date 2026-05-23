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
  try {
    const url = `https://www.ticketmaster.fr/api/ism/donnee-plan-interactif/${idseanc}/${partnerId}/${idmanif}/WEB`;
    const payload = {
      idseanc: idseanc,
      param: JSON.stringify({ e: 2 })
    };
    const res = await axios.post(url, payload, { headers, timeout: 10000 });
    console.log("Sub-array 1 elements:");
    console.log(JSON.stringify(res.data[1], null, 2));
  } catch (err) {
    console.error("Failed:", err.message);
  }
}

run();
