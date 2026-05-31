import fs from "fs";

const html = fs.readFileSync("scratch/elodie.html", "utf8");

const regex = /self\.__next_f\.push\(\[\d+,\s*"(.*?)"\]\)/g;
let match;
let count = 0;
while ((match = regex.exec(html)) !== null) {
  const content = match[1].replace(/\\"/g, '"');
  console.log(`\n--- Next_f Block ${count++} ---`);
  console.log(content.slice(0, 1000));
}
