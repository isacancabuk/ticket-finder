import fs from "fs";

async function main() {
  const fileContent = fs.readFileSync("/Users/isacancabuk/ticketmasteruk/maphandler161.md", "utf8");
  const data = JSON.parse(fileContent.split("\n")[0]);

  const seatInfoList = data.viewInfo.seatInfoList;
  console.log(`Total seats in section 161: ${seatInfoList.length}`);

  // Let's find unique combinations of cdPriceSection and idHoldCode
  const combos = {};
  seatInfoList.forEach(s => {
    const key = `cdPriceSection: ${s.cdPriceSection || "MISSING"} | idHoldCode: ${s.idHoldCode || "MISSING"}`;
    if (!combos[key]) {
      combos[key] = { count: 0, sample: s };
    }
    combos[key].count++;
  });

  console.log("\nUnique seat configurations:");
  for (const [key, val] of Object.entries(combos)) {
    console.log(`- ${key} | Count: ${val.count}`);
    console.log(`  Sample Seat: idSeat=${val.sample.idSeat}, cdRow=${val.sample.cdRow}, cdSeat=${val.sample.cdSeat}`);
  }
}

main().catch(console.error);
