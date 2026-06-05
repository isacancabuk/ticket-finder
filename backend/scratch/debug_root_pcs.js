import { readFile } from "fs/promises";

const TICKETONE_MD = "/Users/isacancabuk/ticketmasteruk/ticketone.md";

async function main() {
  const fileContent = await readFile(TICKETONE_MD, "utf-8");
  const data = JSON.parse(fileContent);

  console.log("Root pcs property:", JSON.stringify(data.pcs, null, 2));
}

main().catch(console.error);
