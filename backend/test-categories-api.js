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

const endpoints = [
  `https://www.ticketmaster.fr/api/ism/categories/${idseanc}`,
  `https://www.ticketmaster.fr/api/ism/categories/${idseanc}/${partnerId}`,
  `https://www.ticketmaster.fr/api/ism/tarifs/${idseanc}`,
  `https://www.ticketmaster.fr/api/ism/tarifs/${idseanc}/${partnerId}`,
  `https://www.ticketmaster.fr/api/ism/donnee-plan-interactif/categories/${idseanc}`,
];

async function probe() {
  for (const url of endpoints) {
    try {
      console.log(`Probing: ${url}...`);
      const res = await axios.get(url, { headers, timeout: 5000 });
      console.log(`SUCCESS GET [${res.status}]:`, JSON.stringify(res.data).slice(0, 300));
    } catch (err) {
      console.log(`FAILED GET [${err.response ? err.response.status : err.message}]`);
    }

    try {
      const res = await axios.post(url, {}, { headers, timeout: 5000 });
      console.log(`SUCCESS POST [${res.status}]:`, JSON.stringify(res.data).slice(0, 300));
    } catch (err) {
      console.log(`FAILED POST [${err.response ? err.response.status : err.message}]`);
    }
  }
}

probe();
