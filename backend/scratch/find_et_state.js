import fs from "fs";

const js = fs.readFileSync("scratch/bundle.js", "utf8");

// Search for useState pattern containing et
// Since we saw: [et,el]=(0,r.useState)(null),[en,ea]=(0,r.useState)(null)... in component H,
// but in the outer component that renders H, what state is et?
// Let's print lines around the instantiation of H or look for [et,
const idx = js.indexOf("deselectTicket:e2,updateTicketEvt:");
if (idx !== -1) {
  console.log("Found instantiation context of H:");
  // Let's look further back (up to 3000 chars)
  console.log(js.slice(idx - 3000, idx));
} else {
  console.log("Not found");
}
