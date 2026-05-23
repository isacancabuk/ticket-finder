import fs from 'fs';

const data = JSON.parse(fs.readFileSync('../../webe2payload.md', 'utf8'));

const categories = data[1] || [];
const blocks = data[2] || [];
const seats = data[3] || [];

// Map category index to blocks
const catToBlocks = { '0': new Set(), '1': new Set(), '2': new Set() };

seats.forEach(s => {
  const catIdx = s[2];
  const blkIdx = parseInt(s[4], 10);
  const block = blocks[blkIdx];
  const blockName = block ? block[2] || block[1] : `Idx:${blkIdx}`;
  
  if (catToBlocks[catIdx]) {
    catToBlocks[catIdx].add(blockName);
  }
});

console.log('Blocks containing Category 1 (index 0, "01", CAT1):', Array.from(catToBlocks['0']));
console.log('Blocks containing Category 3 (index 1, "03", CAT3):', Array.from(catToBlocks['1']));
console.log('Blocks containing Category 2 (index 2, "02", CAT2):', Array.from(catToBlocks['2']));
