import fs from "fs";

async function main() {
  const html = fs.readFileSync("scratch/strokes.html", "utf8");
  const scriptRegex = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let match;
  let count = 0;
  while ((match = scriptRegex.exec(html)) !== null) {
    const attrs = match[1];
    const content = match[2];
    console.log(`Script ${count++}: attrs="${attrs.trim()}" | content_len=${content.length}`);
    if (content.length > 0) {
      console.log(`First 200 chars: ${content.trim().slice(0, 200)}`);
    }
  }
}

main().catch(console.error);
