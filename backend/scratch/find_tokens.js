import fs from "fs";

const html = fs.readFileSync("scratch/elodie.html", "utf8");

const keys = ["publishId", "token", "PublishId", "Token", "tokenRecaptcha"];

console.log("Searching for token keys in HTML...");
for (const key of keys) {
  let idx = html.indexOf(key);
  while (idx !== -1) {
    console.log(`\nFound "${key}" at index ${idx}:`);
    console.log(html.slice(idx - 100, idx + 150));
    idx = html.indexOf(key, idx + 1);
  }
}
