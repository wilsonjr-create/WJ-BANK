"use strict";
const fs = require("node:fs");
const path = require("node:path");

const codes = ["eu","us","gb","ch","jp","br","ca","au","cn","se","no","dk","pl","pt","es","sa","tw","kr","it"];
const root = path.dirname(require.resolve("flag-icons/package.json"));
const destination = path.resolve(__dirname, "../public/flags");
const assets = codes.map(code => ({
  source: path.join(root, "flags", "4x3", code + ".svg"),
  target: path.join(destination, code + ".svg")
}));
assets.push({source: path.join(root, "LICENSE"), target: path.join(destination, "LICENSE")});
for(const asset of assets) {
  if (!fs.existsSync(asset.source)) throw Error("Missing flag-icons asset: " + asset.source);
}
fs.mkdirSync(destination, {recursive: true});
for(const {source,target} of assets) {
  if (!fs.existsSync(target) || !fs.readFileSync(target).equals(fs.readFileSync(source))) {
    fs.copyFileSync(source,target);
  }
}
console.log("PASS | " + codes.length + " currency and language flag assets and license synchronized");
