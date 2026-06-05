import { readFile } from "fs/promises";

const TICKETONE_MD = "/Users/isacancabuk/ticketmasteruk/ticketone.md";

async function main() {
  const fileContent = await readFile(TICKETONE_MD, "utf-8");
  const data = JSON.parse(fileContent);

  const blockRanges = [];
  for (const block of data.blocks) {
    const holds = block.graphics?.[0]?.holds || [];
    const pcBlocks = block.graphics?.[0]?.pcBlock || [];
    if (holds.length > 0 || pcBlocks.length > 0) {
      blockRanges.push({
        name: block.name,
        description: block.blockDescription,
        holds,
        pcBlock: pcBlocks
      });
    }
  }

  console.log(`Found ${blockRanges.length} blocks with ranges:`);
  console.log(JSON.stringify(blockRanges, null, 2));
}

main().catch(console.error);
