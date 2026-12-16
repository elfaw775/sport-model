function overlap(a,b) {
  const area = box => (box.x2-box.x1)*(box.y2-box.y1);
  const w = Math.max(0,Math.min(a.x2,b.x2)-Math.max(a.x1,b.x1));
  const h = Math.max(0,Math.min(a.y2,b.y2)-Math.max(a.y1,b.y1));
  return w*h / (area(a)+area(b)-w*h);
}

export function decode(output, image, box, {threshold, nms_iou}) {
  if (!(nms_iou > 0 && nms_iou < 1)) throw new Error("定位模型去重参数无效");
  if (output.dims.length !== 3 || output.dims[0] !== 1 || output.dims[1] !== 5 || output.dims[2] !== 8400) throw new Error("定位模型输出格式无效");
  const data = output.data, count = output.dims[2], candidates = [], kept = [];
  for (let i=0; i<count; i++) {
    const score = data[4*count+i];
    if (!(score >= threshold && Number.isFinite(score))) continue;
    const x = data[i], y = data[count+i], w = data[2*count+i], h = data[3*count+i];
    if (w>0 && h>0 && [x,y,w,h].every(Number.isFinite)) candidates.push({x1:x-w/2, y1:y-h/2, x2:x+w/2, y2:y+h/2, score});
  }
  candidates.sort((a,b) => b.score-a.score);
  for (const candidate of candidates) {
    if (!kept.some(prior => overlap(prior,candidate) > nms_iou)) kept.push(candidate);
  }
  const unscale = (x, pad, length, original) => Math.max(0, Math.min(original,(x-pad)*original/length));
  return kept.map(b => ({
    x1:unscale(b.x1,box.left,box.width,image.width), x2:unscale(b.x2,box.left,box.width,image.width),
    y1:unscale(b.y1,box.top,box.height,image.height), y2:unscale(b.y2,box.top,box.height,image.height), score:b.score
  })).filter(b => b.x2>b.x1 && b.y2>b.y1);
}
