import fs from "fs";

const js = fs.readFileSync("scratch/bundle.js", "utf8");

const target = 'token:null==et?void 0:et.token';
const idx = js.indexOf(target);
if (idx !== -1) {
  console.log("Found definition surrounding et:");
  console.log(js.slice(idx - 1500, idx + 500));
} else {
  console.log("Target not found");
}
