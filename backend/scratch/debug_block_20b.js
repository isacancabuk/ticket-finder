import { readFile } from "fs/promises";

const TICKETONE_MD = "/Users/isacancabuk/ticketmasteruk/ticketone.md";

async function main() {
  const fileContent = await readFile(TICKETONE_MD, "utf-8");
  const data = JSON.parse(fileContent);

  const block20B = data.blocks.find(b => b.name === "20B");
  console.log("Full block 20B object:");
  console.log(JSON.stringify(block20B, null, 2));
}

main().catch(console.error);
