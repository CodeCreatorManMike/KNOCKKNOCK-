// Keep the printed face, gloves, shoes and outline opaque. Only the red plastic
// changes transparency. Both layers come from the exact same mascot artwork.
const canvas = document.querySelector('#cupman');
const ctx = canvas.getContext('2d');
const mascot = new Image();
let empty, target = 0, level = 0, frame = 0;
mascot.onload = () => {
  empty = document.createElement('canvas');
  empty.width = empty.height = canvas.width;
  const layer = empty.getContext('2d');
  layer.drawImage(mascot, 0, 0, empty.width, empty.height);
  const pixels = layer.getImageData(0, 0, empty.width, empty.height);
  const rgba = pixels.data;
  for (let i = 0; i < rgba.length; i += 4) {
    const redness = Math.min(rgba[i] - rgba[i+1], rgba[i] - rgba[i+2]);
    // The pink tongue and cream highlights retain their printed colours.
    const mask = Math.max(0, Math.min(1, (redness - 85) / 85));
    rgba[i+3] *= 1 - .83 * mask;
  }
  layer.putImageData(pixels, 0, 0);
  draw(target, 0, 0);
};
mascot.src = '/assets/cup-640.webp';
function draw(value, ripple, phase) {
  if (!empty) return;
  const size = canvas.width;
  ctx.clearRect(0, 0, size, size);
  ctx.drawImage(empty, 0, 0);
  // The cup body spans 22% to 71% of the square character illustration.
  const y = size * (.71 - .49 * value / 100);
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(0, size);
  for (let x = 0; x <= size; x += 2)
    ctx.lineTo(x, y + ripple * Math.sin(x / size * 16 + phase));
  ctx.lineTo(size, size);
  ctx.closePath();
  ctx.clip();
  ctx.drawImage(mascot, 0, 0, size, size);
  ctx.restore();
}
export function fillCup(count, animate) {
  cancelAnimationFrame(frame);
  target = Math.max(0, Math.min(100, count));
  if (!animate || matchMedia('(prefers-reduced-motion: reduce)').matches) {
    level = target;
    draw(level, 0, 0);
    return;
  }
  const from = level, start = performance.now();
  function pour(time) {
    const t = Math.min(1, (time-start)/850);
    level = from + (target-from)*(1-(1-t)**3);
    draw(level, 8*Math.sin(t*Math.PI)*(1-t), 12*t);
    if (t<1) frame=requestAnimationFrame(pour);
  }
  frame=requestAnimationFrame(pour);
}
