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

async function testPayload(eVal) {
  try {
    const url = `https://www.ticketmaster.fr/api/ism/donnee-plan-interactif/${idseanc}/${partnerId}/${idmanif}/WEB`;
    console.log(`\nTesting POST with e=${eVal}...`);
    const payload = {
      idseanc: idseanc,
      param: JSON.stringify({ e: eVal })
    };
    const res = await axios.post(url, payload, { headers, timeout: 10000 });
    console.log(`Success e=${eVal}! Status: ${res.status}`);
    if (Array.isArray(res.data)) {
      console.log(`  Root array length: ${res.data.length}`);
      res.data.forEach((arr, idx) => {
        console.log(`  Sub-array ${idx} size: ${arr ? arr.length : "null"}`);
        if (arr && arr.length > 0) {
          console.log(`    First element: ${JSON.stringify(arr[0]).slice(0, 300)}`);
        }
      });
    } else {
      console.log("  Response is not an array:", JSON.stringify(res.data).slice(0, 300));
    }
  } catch (err) {
    console.log(`Failed e=${eVal}:`, err.response ? err.response.status : err.message);
  }
}

async function run() {
  await testPayload(0);
  await testPayload(1);
  await testPayload(2);
}

run();
