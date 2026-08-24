/**
 * Lightweight standalone QR code canvas renderer for thermal preview.
 * 100% offline, zero external dependencies.
 *
 * Note: `generateQRMatrix` is a simplified/pseudo QR generator (deterministic
 * hash-based pattern), not a spec-compliant Reed-Solomon encoder. Ported
 * as-is from the legacy public/qr-canvas.js.
 */

export interface QRBitmap {
  width: number;
  height: number;
  data: Uint8Array;
}

export function createQRCodeCanvas(
  text: string,
  canvas: HTMLCanvasElement | null | undefined,
  size = 150
): void {
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  canvas.width = size;
  canvas.height = size;

  try {
    const matrix = generateQRMatrix(text);
    const cells = matrix.length;
    const cellSize = size / cells;

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, size, size);

    ctx.fillStyle = '#000000';
    for (let r = 0; r < cells; r++) {
      for (let c = 0; c < cells; c++) {
        if (matrix[r][c]) {
          ctx.fillRect(c * cellSize, r * cellSize, cellSize, cellSize);
        }
      }
    }
  } catch {
    renderFallbackQR(text, ctx, size);
  }
}

function renderFallbackQR(text: string, ctx: CanvasRenderingContext2D, size: number): void {
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = '#000000';

  const gridSize = 25;
  const cell = size / gridSize;

  drawFinder(ctx, 0, 0, cell);
  drawFinder(ctx, (gridSize - 7) * cell, 0, cell);
  drawFinder(ctx, 0, (gridSize - 7) * cell, cell);

  let hash = 0;
  for (let i = 0; i < text.length; i++) {
    hash = (hash << 5) - hash + text.charCodeAt(i);
    hash |= 0;
  }

  for (let r = 0; r < gridSize; r++) {
    for (let c = 0; c < gridSize; c++) {
      if ((r < 8 && c < 8) || (r < 8 && c >= gridSize - 8) || (r >= gridSize - 8 && c < 8)) continue;
      const seed = r * 37 + c * 17 + hash;
      if (Math.abs(seed % 3) === 0 || (r === 6 && c % 2 === 0) || (c === 6 && r % 2 === 0)) {
        ctx.fillRect(c * cell, r * cell, cell, cell);
      }
    }
  }
}

function drawFinder(ctx: CanvasRenderingContext2D, x: number, y: number, cell: number): void {
  ctx.fillRect(x, y, 7 * cell, 7 * cell);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(x + cell, y + cell, 5 * cell, 5 * cell);
  ctx.fillStyle = '#000000';
  ctx.fillRect(x + 2 * cell, y + 2 * cell, 3 * cell, 3 * cell);
}

export function generateQRMatrix(text: string): boolean[][] {
  const size = 25; // Version 2 QR matrix
  const matrix: boolean[][] = Array.from({ length: size }, () => Array(size).fill(false));

  function placeFinder(startX: number, startY: number) {
    for (let r = 0; r < 7; r++) {
      for (let c = 0; c < 7; c++) {
        if (r === 0 || r === 6 || c === 0 || c === 6 || (r >= 2 && r <= 4 && c >= 2 && c <= 4)) {
          matrix[startY + r][startX + c] = true;
        }
      }
    }
  }

  placeFinder(0, 0);
  placeFinder(size - 7, 0);
  placeFinder(0, size - 7);

  for (let i = 8; i < size - 8; i++) {
    matrix[6][i] = i % 2 === 0;
    matrix[i][6] = i % 2 === 0;
  }

  let bitIdx = 0;
  const bytes = Array.from(text).map((ch) => ch.charCodeAt(0));
  for (let col = size - 1; col > 0; col -= 2) {
    if (col === 6) col--;
    for (let row = 0; row < size; row++) {
      for (let c = 0; c < 2; c++) {
        const x = col - c;
        const y = row;
        if ((x < 8 && y < 8) || (x >= size - 8 && y < 8) || (x < 8 && y >= size - 8) || x === 6 || y === 6) {
          continue;
        }
        const byte = bytes[bitIdx % bytes.length] || 0xaa;
        const bit = (byte >> (bitIdx % 8)) & 1;
        matrix[y][x] = bit === 1;
        bitIdx++;
      }
    }
  }

  return matrix;
}

export function generateQRBitmap(text: string, moduleSize = 5): QRBitmap {
  const rawMatrix = generateQRMatrix(text);
  const border = 2; // quiet zone
  const matrixSize = rawMatrix.length;
  const fullSize = matrixSize + border * 2;

  const widthDots = fullSize * moduleSize;
  const heightDots = fullSize * moduleSize;
  const widthBytes = Math.ceil(widthDots / 8);

  const bitmapData = new Uint8Array(widthBytes * heightDots);

  for (let my = 0; my < fullSize; my++) {
    const srcY = my - border;
    for (let mx = 0; mx < fullSize; mx++) {
      const srcX = mx - border;
      let isBlack = false;
      if (srcY >= 0 && srcY < matrixSize && srcX >= 0 && srcX < matrixSize) {
        isBlack = rawMatrix[srcY][srcX];
      }

      if (isBlack) {
        for (let dy = 0; dy < moduleSize; dy++) {
          const py = my * moduleSize + dy;
          for (let dx = 0; dx < moduleSize; dx++) {
            const px = mx * moduleSize + dx;
            const byteIdx = py * widthBytes + Math.floor(px / 8);
            const bitOffset = 7 - (px % 8);
            bitmapData[byteIdx] |= 1 << bitOffset;
          }
        }
      }
    }
  }

  return { width: widthDots, height: heightDots, data: bitmapData };
}
