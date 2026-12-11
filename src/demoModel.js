// 用程式畫出來的測試角色：在你的 Nano Banana 圖層準備好之前，用來測試綁骨和追蹤。
// 圖層命名規則和真正的模型一樣，所以這也是一份「該拆成哪些圖層」的範例。
const W = 1000, H = 1400;

const C = {
  skin: '#ffe7da', skinShade: '#f3c9b8', line: '#a8695a',
  hairTop: '#7a68b8', hairBottom: '#3e3170', hairLine: '#2a2050', hairHi: 'rgba(255,255,255,0.28)',
  white: '#ffffff', irisTop: '#3d2a7a', irisBottom: '#b58ae6', pupil: '#1e1240', lash: '#2b1d3d',
  shirt: '#f5f5fb', shirtShade: '#d9dbe9', navy: '#2d3568', red: '#d8374f',
};

function makeLayer(id, bbox, draw, mirror = false) {
  let [x, y, w, h] = bbox;
  if (mirror) x = W - (x + w);
  const c = document.createElement('canvas');
  c.width = Math.ceil(w);
  c.height = Math.ceil(h);
  const ctx = c.getContext('2d');
  ctx.translate(-x, -y);
  if (mirror) {
    ctx.translate(W, 0);
    ctx.scale(-1, 1);
  }
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  draw(ctx);
  return { def: { id, x, y }, image: c };
}

function hairFill(ctx, y0, y1) {
  const g = ctx.createLinearGradient(0, y0, 0, y1);
  g.addColorStop(0, C.hairTop);
  g.addColorStop(1, C.hairBottom);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.strokeStyle = C.hairLine;
  ctx.lineWidth = 3;
  ctx.stroke();
}

// 一束尖尖的頭髮：根部寬、尾端尖，帶一點彎曲
function strand(ctx, rx, ry, tx, ty, width, bend = 0) {
  const mx = (rx + tx) / 2 + bend, my = (ry + ty) / 2;
  ctx.beginPath();
  ctx.moveTo(rx - width / 2, ry);
  ctx.quadraticCurveTo(mx - width * 0.35, my, tx, ty);
  ctx.quadraticCurveTo(mx + width * 0.35, my, rx + width / 2, ry);
  ctx.quadraticCurveTo(rx, ry - width * 0.3, rx - width / 2, ry);
  ctx.closePath();
  hairFill(ctx, ry, ty);
  // 高光
  ctx.beginPath();
  ctx.moveTo(rx - width * 0.12, ry + (ty - ry) * 0.12);
  ctx.quadraticCurveTo(mx - width * 0.05, my - (ty - ry) * 0.1, (rx + tx) / 2 + bend * 0.6, ry + (ty - ry) * 0.42);
  ctx.strokeStyle = C.hairHi;
  ctx.lineWidth = Math.max(2, width * 0.12);
  ctx.stroke();
}

function eyeParts() {
  // 角色的左眼（畫面右邊），右眼用鏡像
  const cx = 575, cy = 508, x0 = 525, x1 = 625;
  const whitePath = (ctx) => {
    ctx.beginPath();
    ctx.moveTo(x0 + 3, cy - 4);
    ctx.bezierCurveTo(x0 + 18, cy - 42, x1 - 22, cy - 40, x1 - 2, cy - 14);
    ctx.bezierCurveTo(x1 - 6, cy + 30, x0 + 22, cy + 38, x0 + 3, cy - 4);
    ctx.closePath();
  };
  const box = [x0 - 14, cy - 60, 128, 106];
  return [
    ['eye_white', box, (ctx) => {
      whitePath(ctx);
      const g = ctx.createLinearGradient(0, cy - 40, 0, cy + 30);
      g.addColorStop(0, '#dcd6f0');
      g.addColorStop(0.35, C.white);
      ctx.fillStyle = g;
      ctx.fill();
    }],
    ['iris', [x0 - 20, cy - 70, 140, 130], (ctx) => {
      ctx.beginPath();
      ctx.ellipse(cx + 2, cy + 2, 27, 34, 0, 0, Math.PI * 2);
      const g = ctx.createLinearGradient(0, cy - 32, 0, cy + 36);
      g.addColorStop(0, C.irisTop);
      g.addColorStop(1, C.irisBottom);
      ctx.fillStyle = g;
      ctx.fill();
      ctx.strokeStyle = '#2a1a55';
      ctx.lineWidth = 2.5;
      ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(cx + 2, cy + 4, 11, 15, 0, 0, Math.PI * 2);
      ctx.fillStyle = C.pupil;
      ctx.fill();
    }],
    ['highlight', [x0 - 20, cy - 70, 140, 130], (ctx) => {
      ctx.fillStyle = 'rgba(255,255,255,0.95)';
      ctx.beginPath();
      ctx.ellipse(cx - 9, cy - 11, 9, 8, -0.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(cx + 13, cy + 16, 4, 0, Math.PI * 2);
      ctx.fill();
    }],
    ['lash_lower', box, (ctx) => {
      ctx.beginPath();
      ctx.moveTo(x0 + 24, cy + 28);
      ctx.quadraticCurveTo(cx + 10, cy + 36, x1 - 12, cy + 16);
      ctx.strokeStyle = C.lash;
      ctx.lineWidth = 2.5;
      ctx.stroke();
    }],
    ['lash_upper', box, (ctx) => {
      ctx.beginPath();
      ctx.moveTo(x0 - 4, cy + 2);
      ctx.bezierCurveTo(x0 + 14, cy - 47, x1 - 18, cy - 46, x1 + 8, cy - 12);
      ctx.strokeStyle = C.lash;
      ctx.lineWidth = 8;
      ctx.stroke();
      // 眼尾的翹睫毛
      ctx.beginPath();
      ctx.moveTo(x1 - 4, cy - 22);
      ctx.quadraticCurveTo(x1 + 10, cy - 30, x1 + 18, cy - 26);
      ctx.moveTo(x1 + 2, cy - 14);
      ctx.quadraticCurveTo(x1 + 12, cy - 14, x1 + 18, cy - 8);
      ctx.lineWidth = 4;
      ctx.stroke();
    }],
    ['eye_closed', box, (ctx) => {
      const y = 470 + 75 * 0.62;
      ctx.beginPath();
      ctx.moveTo(x0 - 2, y - 4);
      ctx.quadraticCurveTo(cx, y + 16, x1 + 6, y - 6);
      ctx.strokeStyle = C.lash;
      ctx.lineWidth = 6;
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(x1 + 2, y - 4);
      ctx.lineTo(x1 + 16, y - 12);
      ctx.lineWidth = 3.5;
      ctx.stroke();
    }],
    ['brow', [x0 - 10, 405, 130, 50], (ctx) => {
      ctx.beginPath();
      ctx.moveTo(x0 + 4, 440);
      ctx.quadraticCurveTo(cx, 418, x1 + 2, 436);
      ctx.strokeStyle = '#4b3a7e';
      ctx.lineWidth = 5;
      ctx.stroke();
    }],
  ];
}

function mouthLayer(id, draw) {
  return makeLayer(id, [440, 590, 120, 90], (ctx) => {
    ctx.strokeStyle = '#8a3f46';
    ctx.lineWidth = 3;
    draw(ctx);
  });
}

function openMouth(ctx, w, h, smile = false) {
  const cx = 500, top = 616;
  ctx.beginPath();
  if (smile) {
    ctx.moveTo(cx - w, top);
    ctx.lineTo(cx + w, top);
  } else {
    ctx.moveTo(cx - w, top + 2);
    ctx.quadraticCurveTo(cx, top - 4, cx + w, top + 2);
  }
  ctx.quadraticCurveTo(cx + w * 0.85, top + h, cx, top + h + 2);
  ctx.quadraticCurveTo(cx - w * 0.85, top + h, cx - w, smile ? top : top + 2);
  ctx.closePath();
  ctx.fillStyle = '#7a2434';
  ctx.fill();
  ctx.save();
  ctx.clip();
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(cx - w, top - 4, w * 2, Math.min(9, h * 0.28));
  ctx.beginPath();
  ctx.ellipse(cx, top + h + 4, w * 0.6, h * 0.42, 0, 0, Math.PI * 2);
  ctx.fillStyle = '#e57c8b';
  ctx.fill();
  ctx.restore();
  ctx.stroke();
}

export function buildDemoModel() {
  const L = [];

  L.push(makeLayer('hair_back', [215, 225, 570, 1060], (ctx) => {
    ctx.beginPath();
    ctx.arc(500, 455, 208, Math.PI, 0);
    ctx.bezierCurveTo(720, 650, 770, 900, 745, 1180);
    ctx.lineTo(705, 1120);
    ctx.lineTo(680, 1270);
    ctx.lineTo(640, 1150);
    ctx.lineTo(600, 1230);
    ctx.lineTo(580, 1000);
    ctx.lineTo(420, 1000);
    ctx.lineTo(400, 1230);
    ctx.lineTo(360, 1150);
    ctx.lineTo(320, 1270);
    ctx.lineTo(295, 1120);
    ctx.lineTo(255, 1180);
    ctx.bezierCurveTo(230, 900, 280, 650, 292, 455);
    ctx.closePath();
    hairFill(ctx, 250, 1270);
  }));

  L.push(makeLayer('neck', [430, 610, 140, 230], (ctx) => {
    ctx.beginPath();
    ctx.moveTo(456, 620);
    ctx.lineTo(544, 620);
    ctx.lineTo(553, 830);
    ctx.lineTo(447, 830);
    ctx.closePath();
    ctx.fillStyle = C.skin;
    ctx.fill();
    const g = ctx.createLinearGradient(0, 640, 0, 720);
    g.addColorStop(0, 'rgba(214,150,135,0.85)');
    g.addColorStop(1, 'rgba(214,150,135,0)');
    ctx.fillStyle = g;
    ctx.fill();
  }));

  L.push(makeLayer('body', [180, 780, 640, 620], (ctx) => {
    ctx.beginPath();
    ctx.moveTo(447, 800);
    ctx.bezierCurveTo(380, 820, 270, 830, 228, 920);
    ctx.bezierCurveTo(200, 1000, 196, 1200, 192, 1400);
    ctx.lineTo(808, 1400);
    ctx.bezierCurveTo(804, 1200, 800, 1000, 772, 920);
    ctx.bezierCurveTo(730, 830, 620, 820, 553, 800);
    ctx.closePath();
    const g = ctx.createLinearGradient(200, 0, 800, 0);
    g.addColorStop(0, C.shirtShade);
    g.addColorStop(0.25, C.shirt);
    g.addColorStop(0.75, C.shirt);
    g.addColorStop(1, C.shirtShade);
    ctx.fillStyle = g;
    ctx.fill();
    ctx.strokeStyle = '#8b8fa8';
    ctx.lineWidth = 3;
    ctx.stroke();
    // V 領裡的皮膚
    ctx.beginPath();
    ctx.moveTo(447, 798);
    ctx.lineTo(553, 798);
    ctx.lineTo(500, 950);
    ctx.closePath();
    ctx.fillStyle = C.skin;
    ctx.fill();
  }));

  L.push(makeLayer('collar', [270, 780, 460, 300], (ctx) => {
    ctx.beginPath();
    ctx.moveTo(440, 795);
    ctx.lineTo(292, 862);
    ctx.lineTo(352, 975);
    ctx.lineTo(500, 1062);
    ctx.lineTo(648, 975);
    ctx.lineTo(708, 862);
    ctx.lineTo(560, 795);
    ctx.lineTo(500, 955);
    ctx.closePath();
    ctx.fillStyle = C.navy;
    ctx.fill();
    ctx.strokeStyle = '#1c2148';
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(310, 872);
    ctx.lineTo(362, 960);
    ctx.lineTo(500, 1040);
    ctx.lineTo(638, 960);
    ctx.lineTo(690, 872);
    ctx.strokeStyle = '#e8eaf6';
    ctx.lineWidth = 4;
    ctx.stroke();
  }));

  L.push(makeLayer('ribbon', [400, 940, 200, 260], (ctx) => {
    ctx.fillStyle = C.red;
    ctx.strokeStyle = '#8f1d30';
    ctx.lineWidth = 3;
    for (const s of [-1, 1]) {
      ctx.beginPath(); // 蝴蝶結的耳朵
      ctx.moveTo(500, 985);
      ctx.bezierCurveTo(500 + s * 50, 945, 500 + s * 95, 960, 500 + s * 85, 1000);
      ctx.bezierCurveTo(500 + s * 75, 1030, 500 + s * 30, 1010, 500, 985);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath(); // 垂下來的帶子
      ctx.moveTo(500 + s * 4, 990);
      ctx.quadraticCurveTo(500 + s * 30, 1080, 500 + s * 45, 1180);
      ctx.lineTo(500 + s * 22, 1165);
      ctx.lineTo(500 + s * 12, 1185);
      ctx.quadraticCurveTo(500 + s * 8, 1080, 500 - s * 6, 995);
      ctx.fill();
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.ellipse(500, 988, 16, 13, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }));

  const ear = (ctx) => {
    ctx.beginPath();
    ctx.ellipse(678, 495, 19, 33, 0.15, 0, Math.PI * 2);
    ctx.fillStyle = C.skin;
    ctx.fill();
    ctx.strokeStyle = C.line;
    ctx.lineWidth = 2.5;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(676, 495, 12, -1.2, 1.2);
    ctx.strokeStyle = C.skinShade;
    ctx.stroke();
  };
  L.push(makeLayer('ear_R', [650, 455, 55, 80], ear, true));
  L.push(makeLayer('ear_L', [650, 455, 55, 80], ear));

  L.push(makeLayer('face', [315, 275, 370, 425], (ctx) => {
    ctx.beginPath();
    ctx.moveTo(325, 460);
    ctx.bezierCurveTo(325, 565, 405, 665, 500, 692);
    ctx.bezierCurveTo(595, 665, 675, 565, 675, 460);
    ctx.arc(500, 460, 175, 0, Math.PI, true);
    ctx.closePath();
    const g = ctx.createRadialGradient(500, 520, 60, 500, 500, 230);
    g.addColorStop(0, C.skin);
    g.addColorStop(1, C.skinShade);
    ctx.fillStyle = g;
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(326, 480);
    ctx.bezierCurveTo(330, 570, 405, 665, 500, 692);
    ctx.bezierCurveTo(595, 665, 670, 570, 674, 480);
    ctx.strokeStyle = C.line;
    ctx.lineWidth = 3;
    ctx.stroke();
  }));

  for (const side of ['R', 'L']) {
    L.push(makeLayer(`blush_${side}`, [540, 560, 110, 60], (ctx) => {
      ctx.filter = 'blur(7px)';
      ctx.beginPath();
      ctx.ellipse(592, 590, 36, 12, 0, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255,120,140,0.45)';
      ctx.fill();
    }, side === 'R'));
  }

  L.push(makeLayer('nose', [485, 560, 30, 35], (ctx) => {
    ctx.beginPath();
    ctx.moveTo(503, 572);
    ctx.lineTo(498, 584);
    ctx.strokeStyle = '#d09484';
    ctx.lineWidth = 3;
    ctx.stroke();
  }));

  L.push(mouthLayer('mouth_closed', (ctx) => {
    ctx.beginPath();
    ctx.moveTo(482, 620);
    ctx.quadraticCurveTo(500, 628, 518, 620);
    ctx.stroke();
  }));
  L.push(mouthLayer('mouth_half', (ctx) => openMouth(ctx, 17, 20)));
  L.push(mouthLayer('mouth_open', (ctx) => openMouth(ctx, 24, 42)));
  L.push(mouthLayer('mouth_smile', (ctx) => {
    ctx.beginPath();
    ctx.moveTo(470, 612);
    ctx.quadraticCurveTo(500, 640, 530, 612);
    ctx.lineWidth = 3.5;
    ctx.stroke();
  }));
  L.push(mouthLayer('mouth_smile_open', (ctx) => openMouth(ctx, 30, 36, true)));

  for (const side of ['R', 'L']) {
    for (const [name, bbox, draw] of eyeParts()) {
      if (name === 'brow') continue;
      L.push(makeLayer(`${name}_${side}`, bbox, draw, side === 'R'));
    }
  }
  for (const side of ['R', 'L']) {
    const [, bbox, draw] = eyeParts().find((p) => p[0] === 'brow');
    L.push(makeLayer(`brow_${side}`, bbox, draw, side === 'R'));
  }

  L.push(makeLayer('ahoge', [470, 140, 110, 140], (ctx) => {
    ctx.beginPath();
    ctx.moveTo(492, 272);
    ctx.bezierCurveTo(490, 210, 520, 160, 560, 150);
    ctx.bezierCurveTo(540, 175, 520, 215, 516, 272);
    ctx.closePath();
    hairFill(ctx, 150, 272);
  }));

  const sideHair = (ctx) => {
    strand(ctx, 662, 360, 705, 900, 64, 30);
  };
  L.push(makeLayer('hair_side_R', [620, 330, 130, 590], sideHair, true));
  L.push(makeLayer('hair_side_L', [620, 330, 130, 590], sideHair));

  L.push(makeLayer('hair_front_base', [295, 245, 410, 250], (ctx) => {
    ctx.beginPath();
    ctx.moveTo(312, 480);
    ctx.arc(500, 470, 190, Math.PI, 0);
    ctx.lineTo(688, 480);
    ctx.quadraticCurveTo(660, 360, 500, 330);
    ctx.quadraticCurveTo(340, 360, 312, 480);
    ctx.closePath();
    hairFill(ctx, 260, 480);
    ctx.beginPath();
    ctx.arc(500, 470, 165, Math.PI * 1.2, Math.PI * 1.55);
    ctx.strokeStyle = C.hairHi;
    ctx.lineWidth = 10;
    ctx.stroke();
  }));

  const bangs = [
    [370, 300, 345, 470, 95, -10],
    [430, 290, 425, 455, 90, 8],
    [500, 288, 505, 440, 95, -6],
    [568, 290, 578, 458, 90, 10],
    [630, 300, 655, 470, 95, 10],
  ];
  bangs.forEach(([rx, ry, tx, ty, w, bend], i) => {
    L.push(makeLayer(`hair_front_${i + 1}`, [Math.min(rx, tx) - w / 2 - 25, ry - 40, Math.abs(tx - rx) + w + 50, ty - ry + 60],
      (ctx) => strand(ctx, rx, ry, tx, ty, w, bend)));
  });

  const model = {
    version: 1,
    name: '測試角色',
    canvas: [W, H],
    rig: {
      head: { center: [500, 480], radius: [178, 212], depth: 0.9, pivot: [500, 760] },
      neck: { top: 640, bottom: 820 },
      body: { center: [500, 1100], radius: [300, 320], depth: 0.35, pivot: [500, 1400], breathTop: 800, breathAmp: 4 },
      eyes: {
        L: { box: [525, 470, 625, 545], close: 0.62 },
        R: { box: [375, 470, 475, 545], close: 0.62 },
      },
      turn: { yaw: 0.7, pitch: 0.75, persp: 5 },
      physicsGain: 1,
    },
    layers: L.map((l) => l.def),
  };
  return { model, images: L.map((l) => l.image) };
}
