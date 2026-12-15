import {createHash} from "node:crypto";

// Mirror the Pages build without placing raw JSON (including # or %) in a URL.
export function catalogPins(catalogText, catalogHash = createHash("sha256").update(catalogText).digest("hex")) {
  const js = `export const catalogText = ${JSON.stringify(catalogText)}, catalogHash = ${JSON.stringify(catalogHash)};`;
  return {shortCircuit:true, url:"data:text/javascript;base64," + Buffer.from(js).toString("base64")};
}
