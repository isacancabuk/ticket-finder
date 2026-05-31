// Unit Test: FIFA Resale robust category matching and parsing logic

function parseFifaSectionString(sectionStr) {
  if (!sectionStr) return [];

  // Regex to extract all valid FIFA category patterns: "Category N" or "Wheelchair"
  // Supports internal commas/spaces between Category and digit (e.g. "Category, 3" -> "category 3")
  const categoryPattern = /(?:category[\s,]+\d|wheelchair)/gi;
  const matches = sectionStr.match(categoryPattern);
  if (matches && matches.length > 0) {
    return matches.map((m) => {
      let normalized = m.trim().toLowerCase();
      normalized = normalized.replace(/category[\s,]+/i, "category ");
      return normalized;
    });
  }

  // If no standard patterns match, fallback to splitting by space + commas
  return sectionStr
    .split(/[\s,]+/)
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s.length > 0);
}

// Define test cases
const testCases = [
  {
    input: "CATEGORY, 3, CATEGORY, 2, CATEGORY 1",
    expected: ["category 3", "category 2", "category 1"]
  },
  {
    input: "CATEGORY 1 CATEGORY 2 CATEGORY 3",
    expected: ["category 1", "category 2", "category 3"]
  },
  {
    input: "Category 1, Category 2, Wheelchair",
    expected: ["category 1", "category 2", "wheelchair"]
  },
  {
    input: "Category,1, Category,2",
    expected: ["category 1", "category 2"]
  },
  {
    input: "category 1,category  2",
    expected: ["category 1", "category 2"]
  },
  {
    input: "CAT1, CAT2",
    expected: ["cat1", "cat2"]
  }
];

let failed = 0;
console.log("=== Running parseFifaSectionString Robustness Tests ===");

testCases.forEach((tc, idx) => {
  const result = parseFifaSectionString(tc.input);
  const passed = JSON.stringify(result) === JSON.stringify(tc.expected);
  
  if (passed) {
    console.log(`✅ Test Case ${idx + 1} Passed: "${tc.input}" -> ${JSON.stringify(result)}`);
  } else {
    console.error(`❌ Test Case ${idx + 1} FAILED!`);
    console.error(`   Input   : "${tc.input}"`);
    console.error(`   Expected: ${JSON.stringify(tc.expected)}`);
    console.error(`   Actual  : ${JSON.stringify(result)}`);
    failed++;
  }
});

console.log("\n=======================================================");
if (failed === 0) {
  console.log("🎉 ALL TESTS PASSED SUCCESSFULLY!");
  process.exit(0);
} else {
  console.error(`💀 ${failed} TESTS FAILED.`);
  process.exit(1);
}
