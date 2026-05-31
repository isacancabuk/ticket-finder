import fs from "fs";

const html = fs.readFileSync("scratch/elodie.html", "utf8");

// Extract all scripts
const regex = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
let match;
let count = 0;
while ((match = regex.exec(html)) !== null) {
  const content = match[1].trim();
  if (content.length > 0 && !content.startsWith("(self.__next_s")) {
    console.log(`\n--- Script ${count++} ---`);
    console.log(content.slice(0, 1000));
  }
}
