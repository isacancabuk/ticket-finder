// Quick test for parseFifaSectionString logic
function parseFifaSectionString(sectionStr) {
  if (!sectionStr) return [];

  const categoryPattern = /(?:(?:front[\s,]+)?category[\s,]+\d|wheelchair)/gi;
  const matches = sectionStr.match(categoryPattern);
  if (matches && matches.length > 0) {
    return matches.map((m) => {
      let normalized = m.trim().toLowerCase();
      normalized = normalized.replace(/front[\s,]+category[\s,]+/i, "front category ");
      normalized = normalized.replace(/category[\s,]+/i, "category ");
      return normalized;
    });
  }

  return sectionStr
    .split(/[\s,]+/)
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s.length > 0);
}

// Test cases
const tests = [
  { input: "CATEGORY 1, CATEGORY 2, CATEGORY 3, CATEGORY 4, FRONT CATEGORY 1, FRONT CATEGORY 2", 
    expected: ["category 1", "category 2", "category 3", "category 4", "front category 1", "front category 2"] },
  { input: "FRONT CATEGORY 1", expected: ["front category 1"] },
  { input: "FRONT CATEGORY 2", expected: ["front category 2"] },
  { input: "Category 1", expected: ["category 1"] },
  { input: "Category 1, Front Category 1", expected: ["category 1", "front category 1"] },
  { input: "CATEGORY 1 CATEGORY 2 FRONT CATEGORY 1", expected: ["category 1", "category 2", "front category 1"] },
  { input: "Wheelchair", expected: ["wheelchair"] },
];

let allPassed = true;
for (const t of tests) {
  const result = parseFifaSectionString(t.input);
  const pass = JSON.stringify(result) === JSON.stringify(t.expected);
  if (!pass) allPassed = false;
  console.log(`${pass ? "✅" : "❌"} Input: "${t.input}"`);
  console.log(`   Expected: ${JSON.stringify(t.expected)}`);
  console.log(`   Got:      ${JSON.stringify(result)}`);
}
console.log(`\n${allPassed ? "ALL TESTS PASSED ✅" : "SOME TESTS FAILED ❌"}`);
