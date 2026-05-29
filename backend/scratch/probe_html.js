import fs from "fs";

async function main() {
  const html = fs.readFileSync("/Users/isacancabuk/ticketmasteruk/html.md", "utf8");
  console.log("Searching for ticket names/prices in HTML...");

  const prices = ["555.45", "483.00", "445.05", "387.00"];
  prices.forEach(p => {
    const idx = html.indexOf(p);
    if (idx !== -1) {
      console.log(`Found price ${p}! Context:`);
      console.log(html.slice(idx - 150, idx + 150));
    } else {
      console.log(`Price ${p} NOT found in HTML.`);
    }
  });

  // Let's search for "14543" (idProduct)
  const pIdx = html.indexOf("14543");
  if (pIdx !== -1) {
    console.log("\nFound 14543! Context:");
    console.log(html.slice(pIdx - 150, pIdx + 150));
  }
}

main().catch(console.error);
