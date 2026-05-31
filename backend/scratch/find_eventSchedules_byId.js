import fs from "fs";

const js = fs.readFileSync("scratch/bundle.js", "utf8");

// Search for eventSchedules.byId
const idx = js.indexOf("eventSchedules.byId");
if (idx !== -1) {
  console.log("Found eventSchedules.byId context:");
  console.log(js.slice(idx - 250, idx + 500));
} else {
  console.log("eventSchedules.byId not found");
}
