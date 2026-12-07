// 简洁胶片树图标：大尺寸有细节，小尺寸保持清晰
// 深色圆角底 + 亮黄胶片树剪影
const fs = require('fs');
const path = require('path');

const YELLOW = [0xff, 0xf4, 0x4f];
const BG = [0x1a, 0x1d, 0x21];
const TRANSPARENT = [0, 0, 0, 0];

function put(buf, W, x, y, c) {
  if (x < 0 || x >= W || y < 0 || y >= W) return;
  const i = (y * W + x) * 4;
  buf[i] = c[2]; buf[i + 1] = c[1]; buf[i + 2] = c[0]; buf[i + 3] = c.length === 4 ? c[3] : 0xff;
}

function drawRoundedRect(buf, size, r, fill) {
  const W = size;
  for (let y = 0; y < W; y++) {
    for (let x = 0; x < W; x++) {
      // 计算最近的角落
      const corner = (() => {
        if (x < r && y < r) return { cx: r, cy: r };
        if (x >= W - r && y < r) return { cx: W - r - 1, cy: r };
        if (x < r && y >= W - r) return { cx: r, cy: W - r - 1 };
        if (x >= W - r && y >= W - r) return { cx: W - r - 1, cy: W - r - 1 };
        return null;
      })();
      if (corner) {
        const dx = x - corner.cx, dy = y - corner.cy;
        if (dx * dx + dy * dy > r * r) continue; // 圆角外不画
      }
      put(buf, W, x, y, fill);
    }
  }
}

// 画胶片树：三个叠加圆形 + 树干
function drawFilmTree(buf, size) {
  const W = size;
  const cx = W / 2;
  // 树干
  const trunkTop = Math.round(W * 0.50);
  const trunkBottom = Math.round(W * 0.82);
  const trunkW = Math.max(2, Math.round(W * 0.07));
  for (let y = trunkTop; y <= trunkBottom; y++) {
    for (let dx = -Math.floor(trunkW / 2); dx <= Math.ceil(trunkW / 2); dx++) {
      put(buf, W, Math.round(cx + dx), y, YELLOW);
    }
  }
  // 地面横线
  for (let dx = -Math.round(W * 0.28); dx <= Math.round(W * 0.28); dx++) {
    put(buf, W, Math.round(cx + dx), trunkBottom + 1, YELLOW);
    put(buf, W, Math.round(cx + dx), trunkBottom + 2, YELLOW);
  }
  // 三个圆形树冠（从上到下逐渐变大）
  const circles = [
    { cy: Math.round(W * 0.28), r: Math.round(W * 0.18) },
    { cy: Math.round(W * 0.38), r: Math.round(W * 0.22) },
    { cy: Math.round(W * 0.48), r: Math.round(W * 0.19) }
  ];
  circles.forEach(c => {
    for (let y = c.cy - c.r; y <= c.cy + c.r; y++) {
      for (let x = Math.max(0, cx - c.r); x < Math.min(W, cx + c.r + 1); x++) {
        const dx = x - cx, dy = y - c.cy;
        if (dx * dx + dy * dy <= c.r * c.r) {
          put(buf, W, x, y, YELLOW);
        }
      }
    }
  });
  // 胶片孔（每个圆上挖5个小圆）
  const holeScales = [0.20, 0.20, 0.20];
  circles.forEach((c, i) => {
    const holeR = Math.max(1, Math.round(c.r * holeScales[i]));
    const pts = [
      [0, -c.r * 0.55], [-c.r * 0.55, 0], [c.r * 0.55, 0], [0, c.r * 0.55], [0, 0]
    ];
    pts.forEach(([ox, oy]) => {
      const hx = Math.round(cx + ox), hy = Math.round(c.cy + oy);
      for (let y = hy - holeR; y <= hy + holeR; y++) {
        for (let x = hx - holeR; x <= hx + holeR; x++) {
          const dx = x - hx, dy = y - hy;
          if (dx * dx + dy * dy <= holeR * holeR) {
            put(buf, W, x, y, BG);
          }
        }
      }
    });
  });
}

function drawIcon(size) {
  const W = size;
  const buf = Buffer.alloc(W * W * 4);
  // 1. 圆角矩形底
  const r = Math.max(2, Math.round(W * 0.18));
  drawRoundedRect(buf, W, r, BG);
  // 2. 胶片树
  drawFilmTree(buf, W);
  return buf;
}

// === BMP 写入（顶向下 + 32bit 真彩）===
function pixelsToBmp(pixels, size) {
  const W = size, H = size;
  const rowSize = W * 4;
  const pixelArraySize = rowSize * H;
  const fileSize = 54 + pixelArraySize;
  const bmp = Buffer.alloc(fileSize);
  let p = 0;
  bmp.write('BM', p); p += 2;
  bmp.writeUInt32LE(fileSize, p); p += 4;
  bmp.writeUInt32LE(0, p); p += 4;
  bmp.writeUInt32LE(54, p); p += 4;
  bmp.writeUInt32LE(40, p); p += 4;
  bmp.writeInt32LE(W, p); p += 4;
  bmp.writeInt32LE(-H, p); p += 4;  // 负数 = 顶向下
  bmp.writeUInt16LE(1, p); p += 2;
  bmp.writeUInt16LE(32, p); p += 2;
  bmp.writeUInt32LE(0, p); p += 4;
  bmp.writeUInt32LE(pixelArraySize, p); p += 4;
  bmp.writeInt32LE(0, p); p += 4;
  bmp.writeInt32LE(0, p); p += 4;
  bmp.writeUInt32LE(0, p); p += 4;
  bmp.writeUInt32LE(0, p); p += 4;
  pixels.copy(bmp, p);
  return bmp;
}

// === ICO 打包 ===
function buildIco(bmps, sizes) {
  const count = bmps.length;
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); header.writeUInt16LE(1, 2); header.writeUInt16LE(count, 4);
  const entries = bmps.map((bmp, i) => {
    const size = sizes[i];
    const e = Buffer.alloc(16);
    e.writeUInt8(size >= 256 ? 0 : size, 0);
    e.writeUInt8(size >= 256 ? 0 : size, 1);
    e.writeUInt8(0, 2); e.writeUInt8(0, 3);
    e.writeUInt16LE(1, 4); e.writeUInt16LE(32, 6);
    e.writeUInt32LE(bmp.length, 8);
    return { e, bmp };
  });
  let offset = 6 + count * 16;
  entries.forEach(({ e }) => { e.writeUInt32LE(offset, 12); offset += e.readUInt32LE(8); });
  return Buffer.concat([header, ...entries.map(x => x.e), ...entries.map(x => x.bmp)]);
}

const sizes = [256, 64, 48, 32, 16];
const bmps = sizes.map(s => pixelsToBmp(drawIcon(s), s));
const ico = buildIco(bmps, sizes);
fs.writeFileSync(path.join(__dirname, 'icon.ico'), ico);
console.log('icon.ico:', ico.length, 'bytes');

// 同步到 release8
fs.copyFileSync(path.join(__dirname, 'icon.ico'), path.join(__dirname, 'release8', '制片工作台-win32-x64', 'resources', 'app', 'icon.ico'));
console.log('Copied to release8');
