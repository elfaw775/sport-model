import {sha256} from "./detectors.js";

// This is a byte source only. Never parse, extract or execute a supplied ZIP.
// The site's pinned catalog specifies every offset, length and part digest.
export async function importModelPack(file, pack, progress) {
  if (!pack || file.size !== pack.bytes) throw new Error("请选择完整的 " + pack?.name + " 原包，无需解压。");
  const cache = await globalThis.caches.open("equivision-model-parts-v1");
  const root = new URL("./models/chunks/", import.meta.url);
  let done = 0;
  const count = pack.files.reduce((sum, model) => sum + model.parts.length, 0);
  for (const model of pack.files) {
    let cursor = model.offset;
    for (const part of model.parts) {
      const bytes = await file.slice(cursor, cursor + part.bytes).arrayBuffer();
      if (bytes.byteLength !== part.bytes || await sha256(bytes) !== part.sha256) {
        throw new Error("模型包内容与当前版本不符，请重新获取 " + pack.name + "。");
      }
      const url = new URL(part.sha256 + ".bin", root);
      await cache.put(url, new Response(bytes));
      await cache.delete(new URL("?partial=1", url)).catch(() => {});
      cursor += part.bytes;
      progress?.("正在校验并导入模型 " + (++done) + " / " + count);
    }
  }
}
