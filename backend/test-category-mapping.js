import fs from "fs";

const html = fs.readFileSync("/Users/isacancabuk/ticketmasteruk/backend/temp-fr-page.html", "utf8");

// Look for lines containing "24" or "94"
const lines = html.split("\n");
lines.forEach((line, idx) => {
  if (line.includes('"24"') || line.includes('"94"') || line.includes('"10"') || line.includes('24:') || line.includes('94:')) {
    console.log(`Line ${idx + 1}: ${line.trim().slice(0, 300)}`);
  }
});
