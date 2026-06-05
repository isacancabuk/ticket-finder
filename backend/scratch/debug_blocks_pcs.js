import { readFile } from "fs/promises";
import path from "path";

const TICKETONE_MD = "/Users/isacancabuk/ticketmasteruk/ticketone.md";

async function main() {
  const fileContent = await readFile(TICKETONE_MD, "utf-8");
  const data = JSON.parse(fileContent);

  const blocksWithPc = [];
  for (const block of data.blocks) {
    const pcBlocks = block.graphics?.[0]?.pcBlock || [];
    if (pcBlocks.length > 0) {
      blocksWithPc.push({
        name: block.name,
        description: block.blockDescription,
        pcBlock: pcBlocks
      });
    }
  }

  console.log(`Found ${blocksWithPc.length} blocks with pcBlock. Sample (first 20):`);
  console.log(JSON.stringify(blocksWithPc.slice(0, 20), null, 2));
}

main().catch(console.error);
