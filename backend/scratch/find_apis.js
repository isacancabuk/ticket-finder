import fs from "fs";

const html = fs.readFileSync("scratch/elodie.html", "utf8");

// Look for URLs or paths starting with /
const pathRegex = /\/[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)+/g;
const paths = new Set();
let match;
while ((match = pathRegex.exec(html)) !== null) {
  paths.add(match[0]);
}

console.log("Found paths in HTML:");
for (const p of paths) {
  if (p.includes("api") || p.includes("event") || p.includes("web") || p.includes("sched") || p.includes("ticket")) {
    console.log("  ", p);
  }
}

// Check for absolute URLs
const urlRegex = /https?:\/\/[^\s"\']+/g;
const urls = new Set();
while ((match = urlRegex.exec(html)) !== null) {
  urls.add(match[0]);
}

console.log("\nFound absolute URLs in HTML:");
for (const u of urls) {
  if (u.includes("ticketmaster") || u.includes("api") || u.includes("json")) {
    console.log("  ", u);
  }
}
