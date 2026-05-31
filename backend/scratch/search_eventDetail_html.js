import fs from "fs";

const html = fs.readFileSync("scratch/elodie.html", "utf8");

// Case-insensitive search for eventDetail
const regex = /eventDetail/gi;
const count = (html.match(regex) || []).length;
console.log(`Matched "eventDetail" ${count} times.`);

let idx = html.toLowerCase().indexOf("eventdetail");
while (idx !== -1) {
  console.log(`\nMatch at ${idx}:`);
  console.log(html.slice(idx - 100, idx + 200));
  idx = html.toLowerCase().indexOf("eventdetail", idx + 1);
}
