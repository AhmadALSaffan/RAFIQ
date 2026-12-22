// Draws the app's twelve people (Open Peeps, CC0; react-peeps, MIT) into small SVG files, so the
// app ships only these instead of the whole library. Run after changing a scene:
//   node scripts/people.cjs
const { writeFileSync } = require("node:fs");
const { join } = require("node:path");
const { createElement } = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const Peep = require("react-peeps").default;

const SCENES = {
  chat: { body: "Coffee", face: "Calm", hair: "Hijab" },
  tasks: { body: "PointingFingerWB", face: "Driven", hair: "ShortVolumed" },
  designs: { body: "Device", face: "Cheeky", hair: "Bun" },
  schedule: { body: "MediumWB", face: "EyesClosed", hair: "Short" },
  models: { body: "Geek", face: "Smile", hair: "Pomp", accessory: "GlassRoundThick" },
  work: { body: "Paper", face: "Serious", hair: "MediumStraight" },
  search: { body: "Explaining", face: "Suspicious", hair: "Medium" },
  welcome: { body: "RoboDanceWB", face: "SmileBig", hair: "Afro" },
  connect: { body: "PointingUp", face: "Explaining", hair: "Turban" },
  motion: { body: "Gaming", face: "LoveGrin", hair: "BunCurly", accessory: "SunglassWayfarer" },
  settings: { body: "Turtleneck", face: "Calm", hair: "GrayShort", accessory: "GlassRound" },
  thinking: { body: "Explaining", face: "Explaining", hair: "Hijab" },
};
const FULL_FIGURE = new Set(["PointingFingerWB", "RoboDanceWB", "MediumWB"]);
const INK = "#010203";
const PAPER = "#fdfcfb";

for (const [scene, part] of Object.entries(SCENES)) {
  const viewBox = FULL_FIGURE.has(part.body) ? { x: "-200", y: "0", width: "1400", height: "1600" } : { x: "0", y: "0", width: "850", height: "1200" };
  const svg = renderToStaticMarkup(createElement(Peep, { ...part, strokeColor: INK, backgroundColor: PAPER, viewBox }))
    // The colours follow the theme: ink is the text colour, paper a CSS variable.
    .replaceAll(`"${INK}"`, '"currentColor"')
    .replaceAll(`fill="${PAPER}"`, 'style="fill:var(--people-paper)"')
    .replaceAll(`stroke="${PAPER}"`, 'style="stroke:var(--people-paper)"')
    .replace(/-?\d+\.\d{2,}/g, (n) => String(Math.round(Number(n) * 10) / 10));
  if (svg.includes(INK) || svg.includes(PAPER)) throw new Error(`${scene}: a colour was left as it is`);
  writeFileSync(join(__dirname, "../src/assets/people", `${scene}.svg`), svg);
  console.log(scene, `${Math.round(svg.length / 1024)} KB`, svg.slice(0, 200), "ids:", (svg.match(/ id="/g) ?? []).length, "two styles:", /style="[^"]*"[^>]*style="/.test(svg));
}
