const base32Chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function base32Decode(str) {
  let bits = "";
  for (let i = 0; i < str.length; i++) {
    const char = str[i].toUpperCase();
    const val = base32Chars.indexOf(char);
    if (val === -1) {
      continue;
    }
    bits += val.toString(2).padStart(5, "0");
  }

  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) {
    bytes.push(parseInt(bits.slice(i, i + 8), 2));
  }
  return Buffer.from(bytes);
}

const testStrings = [
  "IIYTMORUHIZDE",
  "IIYTMORUHIYTE",
  "II3TUNJ2GEZA",
  "IM3TUMZ2GE3A",
  "IIYTKORWHIZDA",
  "IIYTMORSGM5DCOA" // from resale
];

for (const s of testStrings) {
  const buf = base32Decode(s);
  console.log(`${s} -> hex: ${buf.toString("hex")} -> ascii: ${buf.toString("utf8")}`);
}
