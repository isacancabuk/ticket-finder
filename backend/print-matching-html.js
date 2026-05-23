import axios from "axios";

const TM_FR_COOKIE = process.env.TM_FR_COOKIE || "";
const url = "https://www.ticketmaster.fr/fr/manifestation/tayc-billet/idmanif/659191";

const headers = {
  "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8",
  "Accept-Language": "fr-FR,fr;q=0.9,en-US;q=0.8,en;q=0.7",
  "Cookie": TM_FR_COOKIE,
};

async function run() {
  const res = await axios.get(url, { headers });
  const html = res.data;
  
  console.log("=== KEYWORDS CONTEXT ===");
  const idx = html.toLowerCase().indexOf("accor");
  if (idx !== -1) {
    console.log("Found 'Accor' at index:", idx);
    console.log("Snippet:", html.substring(Math.max(0, idx - 100), Math.min(html.length, idx + 200)));
  } else {
    console.log("'Accor' not found!");
  }
}

run();
