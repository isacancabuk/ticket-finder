import fs from "fs";

const js = fs.readFileSync("scratch/bundle.js", "utf8");

// Search for mapsApiUrl
const idx = js.indexOf("mapsApiUrl");
if (idx !== -1) {
  console.log("Found mapsApiUrl context:");
  console.log(js.slice(idx - 1000, idx + 1000));
} else {
  console.log("mapsApiUrl not found in bundle.js");
}
