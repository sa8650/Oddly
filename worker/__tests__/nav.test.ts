import { safeNext } from "../../src/lib/nav";

const cases: [string | null, string][] = [
  [null, "/"],
  ["", "/"],
  ["/portfolio", "/portfolio"],
  ["/markets/some-slug?tab=x", "/markets/some-slug?tab=x"],
  ["//evil.example", "/"],
  ["/\\evil.example", "/"],
  ["https://evil.example", "/"],
  ["javascript:alert(1)", "/"],
  ["/x\u0009y", "/"],
  ["/x\ny", "/"],
  ["evil.example", "/"],
  ["/" + "a".repeat(400), "/"],
];
let fail = 0;
for (const [input, want] of cases) {
  const got = safeNext(input);
  if (got !== want) {
    fail++;
    console.error("FAIL", JSON.stringify(input), "->", JSON.stringify(got), "want", JSON.stringify(want));
  }
}
console.log(`${cases.length - fail} passed, ${fail} failed`);
if (fail) process.exit(1);
