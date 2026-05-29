import fs from "fs";

async function main() {
  const fileContent = fs.readFileSync("/Users/isacancabuk/ticketmasteruk/maphandler.md", "utf8");
  const data = JSON.parse(fileContent.split("\n")[0]);

  const svgText = data.performanceInfo.svgData;
  console.log("Searching for style tags in SVG...");
  const styleRegex = /<style[^>]*>([\s\S]*?)<\/style>/gi;
  let match;
  while ((match = styleRegex.exec(svgText)) !== null) {
    console.log("Found style tag! Length:", match[1].length);
    console.log(match[1].slice(0, 1000));
  }
}

main().catch(console.error);
