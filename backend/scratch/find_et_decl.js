import fs from "fs";

const js = fs.readFileSync("scratch/bundle.js", "utf8");

// Search for useState or declaration of et
const searchRegexes = [
  /\[et,\s*[a-zA-Z0-9_$]+\]\s*=/g,
  /et\s*=\s*[a-zA-Z0-9_$]+\.eventDetail/g,
  /et\s*=\s*[a-zA-Z0-9_$]+\.config/g,
];

for (const regex of searchRegexes) {
  let match;
  while ((match = regex.exec(js)) !== null) {
    console.log(`Matched "${match[0]}" at index ${match.index}:`);
    console.log(js.slice(match.index - 200, match.index + 200));
  }
}
