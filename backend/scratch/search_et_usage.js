import fs from "fs";

const js = fs.readFileSync("scratch/bundle.js", "utf8");

// We want to find the declaration of et inside the parent component.
// The parent component has a line: "deselectTicket:e2,updateTicketEvt:e=>{en(),e1(e)},eventScheduleId:el,configId:null==et?void 0:et.configId"
// Let's search for "configId:null==et?void 0:et.configId" and find its index.
const target = "configId:null==et?void 0:et.configId";
const idx = js.indexOf(target);
if (idx !== -1) {
  // Let's search backwards from this index for "et = " or "et="
  const sub = js.slice(idx - 5000, idx);
  console.log("Searching backwards for et declaration...");
  
  // Find all matches of et= or et = in sub
  const regex = /\bet\s*=\s*/g;
  let match;
  while ((match = regex.exec(sub)) !== null) {
    console.log(`Found "et=" at index ${match.index}:`);
    console.log(sub.slice(match.index - 50, match.index + 150));
  }
  
  // Also look for [et, in sub
  const regex2 = /\[et\b/g;
  while ((match = regex2.exec(sub)) !== null) {
    console.log(`Found "[et" at index ${match.index}:`);
    console.log(sub.slice(match.index - 50, match.index + 150));
  }
} else {
  console.log("target not found");
}
