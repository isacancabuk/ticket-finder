import fs from "fs";

const html = fs.readFileSync("scratch/elodie.html", "utf8");

// We want to find all script tags that do self.__next_f.push or self.__next_f
const regex = /self\.__next_f\.push\(\[(.*?)\]\)/g;
let match;
while ((match = regex.exec(html)) !== null) {
  console.log("------------------- NEXT_F PUSH -------------------");
  try {
    const raw = match[1];
    console.log(raw.slice(0, 1000));
  } catch (e) {
    console.error(e);
  }
}
