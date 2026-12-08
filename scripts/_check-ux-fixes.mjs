import fs from "node:fs";

const tg = fs.readFileSync("tutorial-guide.js", "utf8");
const app = fs.readFileSync("app.js", "utf8");

const checks = [
  ["brief-see-prompt step", /id:\s*["']brief-see-prompt["']/.test(tg)],
  ["prompt-ack expect", /expect:\s*["']prompt-ack["']/.test(tg)],
  ["prompt-ready setup", /setup === ["']prompt-ready["']/.test(app)],
  [
    "option-pick builds prompt before advance",
    /state\.prompt = buildPrompt\(section, option\.label\)/.test(app) &&
      /tutorialOnAction\(["']option-pick["']\)/.test(app),
  ],
  ["tut-prompt-ack bound", /data-action='tut-prompt-ack'/.test(app)],
  ["selection reset helper", /shouldPreserveArticleSelectionOnSectionEnter/.test(app)],
  ["tut-rel-seed bound", /data-action='tut-rel-seed'/.test(app)],
  ["prepareTutorialRelTree on guiding open", /if \(isGuiding\(\)\) \{\s*\n\s*\/\/ Always hard-prep/.test(app)],
];

let failed = 0;
for (const [name, ok] of checks) {
  console.log(ok ? "OK  " : "MISS", name);
  if (!ok) failed += 1;
}
process.exit(failed ? 1 : 0);
