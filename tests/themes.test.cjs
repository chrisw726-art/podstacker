const { test } = require("node:test");
const assert = require("node:assert/strict");
const { themes, getMetalPalette } = require("./load-typescript.cjs")("src/theme/themes.ts");

const luminance = hex => {
  const values = hex.slice(1).match(/../g).map(value => parseInt(value, 16) / 255);
  const linear = values.map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  return linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
};
const contrast = (a, b) => {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
};

test("all saved theme names remain valid and the new metal finishes have complete palettes", () => {
  for (const name of ["default", "dark", "light", "midnight", "sunset", "ocean", "automotive", "burgundy", "forest", "amber", "copper", "teal"]) {
    const theme = themes[name];
    assert.ok(theme, name);
    assert.equal(typeof theme.isDark, "boolean", name);
    for (const property of ["appBackground", "surface", "surfaceVariant", "brandPrimary", "brandSecondary", "textPrimary", "textSecondary", "textTertiary", "divider", "error", "success"]) {
      assert.match(theme[property], /^#[0-9a-f]{6}$/i, name + "." + property);
    }
    const metal = getMetalPalette(theme);
    assert.equal(metal, theme.metal);
    for (const [field, count] of [["rim", 4], ["panel", 3], ["buttonRim", 3], ["button", 3], ["subtleRim", 3], ["subtleFace", 3]]) {
      assert.equal(metal[field].length, count, name + "." + field);
      metal[field].forEach(color => assert.match(color, /^#[0-9a-f]{6}$/i));
    }
  }
});

test("metallic cards and playback buttons retain readable text contrast in every theme", () => {
  for (const [name, theme] of Object.entries(themes)) {
    for (const surface of [theme.appBackground, theme.surface, ...theme.metal.panel]) {
      assert.ok(contrast(theme.textPrimary, surface) >= 4.5, name + " primary text on " + surface);
      assert.ok(contrast(theme.textSecondary, surface) >= 4.5, name + " secondary text on " + surface);
    }
    for (const surface of theme.metal.button) {
      assert.ok(contrast(theme.metal.buttonInk, surface) >= 4.5, name + " playback icon on " + surface);
    }
  }
});

test("a partial theme can safely resolve a metallic fallback for isolated renderers", () => {
  const palette = getMetalPalette({ appBackground: "#000000" });
  assert.equal(palette.panel.length, 3);
  assert.equal(palette.button.length, 3);
});
