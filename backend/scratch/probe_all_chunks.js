import axios from "axios";

const relativePaths = [
  "/biglietti/_next/static/chunks/webpack-3c0f21026d305cad.js",
  "/biglietti/_next/static/chunks/fd9d1056-060792baf4eacf2e.js",
  "/biglietti/_next/static/chunks/6390-f31e6b9db230acb2.js",
  "/biglietti/_next/static/chunks/main-app-62127d4a920d57eb.js",
  "/biglietti/_next/static/chunks/3294-aa7129138aaabc19.js",
  "/biglietti/_next/static/chunks/app/layout-425e76f770d1ae45.js",
  "/biglietti/_next/static/chunks/4b1a69f1-02e215044f55f186.js",
  "/biglietti/_next/static/chunks/638-6e864d7d846509ab.js",
  "/biglietti/_next/static/chunks/8008-6913cdce23ac48f7.js",
  "/biglietti/_next/static/chunks/app/error-13bed5f4520ce714.js",
  "/biglietti/_next/static/chunks/9171-fa81f187fa91d53d.js",
  "/biglietti/_next/static/chunks/4067-2060c76e4c7de4ce.js",
  "/biglietti/_next/static/chunks/1507-45a8275377cf05fb.js",
  "/biglietti/_next/static/chunks/app/not-found-353e460440b1ccd7.js",
  "/biglietti/_next/static/chunks/app/global-error-a185539a967b6366.js",
  "/biglietti/_next/static/chunks/13b76428-da5da6cde3f4f330.js",
  "/biglietti/_next/static/chunks/7562-5b1f9a0c63584f66.js",
  "/biglietti/_next/static/chunks/7122-4ced6230ae7424b8.js",
  "/biglietti/_next/static/chunks/1232-adfc863083730111.js",
  "/biglietti/_next/static/chunks/4467-e9e3bb1e301448a4.js",
  "/biglietti/_next/static/chunks/158-ea4943f56f7c817a.js",
  "/biglietti/_next/static/chunks/9248-8d55c32bd22dd132.js",
  "/biglietti/_next/static/chunks/6639-f06c52ead3b077fe.js",
  "/biglietti/_next/static/chunks/app/%5BeventDescription%5D/event/%5BeventScheduleId%5D/%5B%5B...channel%5D%5D/page-c18331c60de881db.js"
];

async function main() {
  console.log("Searching all chunks for event-schedules or best-seats...");
  for (const path of relativePaths) {
    const url = `https://www.ticketmaster.it${path}`;
    try {
      const res = await axios.get(url, {
        headers: {
          "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        }
      });
      const js = res.data;
      if (js.includes("event-schedules") || js.includes("best-seats")) {
        console.log(`FOUND in chunk: ${path}`);
        
        // Print the context
        let idx1 = js.indexOf("event-schedules");
        if (idx1 !== -1) {
          console.log(`  Context event-schedules:`, js.slice(idx1 - 100, idx1 + 150));
        }
        let idx2 = js.indexOf("best-seats");
        if (idx2 !== -1) {
          console.log(`  Context best-seats:`, js.slice(idx2 - 100, idx2 + 150));
        }
      }
    } catch (e) {
      console.log(`Failed to fetch ${path}: ${e.message}`);
    }
  }
  console.log("Search finished.");
}

main();
