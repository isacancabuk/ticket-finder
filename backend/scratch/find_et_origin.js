import fs from "fs";

const js = fs.readFileSync("scratch/bundle.js", "utf8");

const keys = ["mapImage", "configId"];
for (const key of keys) {
  let idx = js.indexOf(key);
  while (idx !== -1) {
    console.log(`\n=================== ${key} match at ${idx} ===================`);
    console.log(js.slice(idx - 100, idx + 200));
    idx = js.indexOf(key, idx + 1);
  }
}
