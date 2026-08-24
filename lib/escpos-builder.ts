/**
 * ESC/POS & TSPL dual command generator for thermal receipt & label printers.
 * Optimized for Scanlife / Xprinter XP-Q600, POS-58, POS-80, and standard
 * thermal label/receipt printers.
 *
 * Ported from legacy public/escpos-builder.js.
 */

import { generateQRBitmap } from './qr-canvas';
import type { ParsedAst } from './xml-parser';

const LF = 0x0a;
const FF = 0x0c; // Form Feed (advances to next label gap/mark on label printers)
const ESC = 0x1b;
const GS = 0x1d;

export interface HexAnnotation {
  offset: number;
  length: number;
  hex: string;
  description: string;
}

export interface ESCPOSBuilderOptions {
  paperWidth?: number;
  mediaType?: 'continuous' | 'gap' | 'blackmark';
  protocol?: 'escpos' | 'tspl';
  qrMode?: 'auto' | 'raster' | 'native';
}

export interface QRCodeOptions {
  size?: number;
  moduleSize?: number;
  ecc?: string;
  align?: 'left' | 'center' | 'right';
}

export interface BarcodeOptions {
  type?: string;
  height?: number;
  width?: number;
  hri?: boolean;
  align?: 'left' | 'center' | 'right';
}

export interface PrintOptions {
  protocol?: 'escpos' | 'tspl';
  mediaType?: 'continuous' | 'gap' | 'blackmark';
  qrMode?: 'auto' | 'raster' | 'native';
  paperWidth?: number;
  labelWidthMm?: number;
  labelHeightMm?: number;
  gapMm?: number;
  cutMode?: string;
}

export class ESCPOSBuilder {
  buffer: number[] = [];
  annotations: HexAnnotation[] = [];
  paperWidth: number;
  mediaType: 'continuous' | 'gap' | 'blackmark';
  protocol: 'escpos' | 'tspl';
  qrMode: 'auto' | 'raster' | 'native';
  private encoder = new TextEncoder();

  constructor(options: ESCPOSBuilderOptions = {}) {
    this.paperWidth = options.paperWidth || 48;
    this.mediaType = options.mediaType || 'continuous';
    this.protocol = options.protocol || 'escpos';
    this.qrMode = options.qrMode || 'auto';
  }

  reset(): this {
    this.buffer = [];
    this.annotations = [];
    return this;
  }

  addBytes(byteArray: ArrayLike<number>, description = ''): this {
    const offset = this.buffer.length;
    for (let i = 0; i < byteArray.length; i++) {
      this.buffer.push(byteArray[i]);
    }
    if (description) {
      const hexStr = Array.from(byteArray)
        .slice(0, 16)
        .map((b) => b.toString(16).padStart(2, '0').toUpperCase())
        .join(' ');
      this.annotations.push({
        offset,
        length: byteArray.length,
        hex: hexStr + (byteArray.length > 16 ? ' …' : ''),
        description
      });
    }
    return this;
  }

  init(): this {
    return this.addBytes([ESC, 0x40], 'Init / Reset Printer (ESC @)');
  }

  beep(times = 2, duration = 2): this {
    return this.addBytes([ESC, 0x42, times, duration], `Beep / Buzzer (${times} times)`);
  }

  setAlign(align: string): this {
    let n = 0;
    if (align === 'center') n = 1;
    else if (align === 'right') n = 2;
    return this.addBytes([ESC, 0x61, n], `Set Align: ${align.toUpperCase()} (ESC a ${n})`);
  }

  setBold(enable = true): this {
    const n = enable ? 1 : 0;
    return this.addBytes([ESC, 0x45, n], `Bold ${enable ? 'ON' : 'OFF'} (ESC E ${n})`);
  }

  setUnderline(mode: boolean | number = true): this {
    const n = mode === 2 ? 2 : mode ? 1 : 0;
    return this.addBytes([ESC, 0x2d, n], `Underline ${n > 0 ? 'ON' : 'OFF'} (ESC - ${n})`);
  }

  setSize(size?: string): this {
    let n = 0x00;
    if (size === 'double-height' || size === 'tall') n = 0x01;
    else if (size === 'double-width' || size === 'wide') n = 0x10;
    else if (size === 'double' || size === 'large' || size === '2x') n = 0x11;
    return this.addBytes([GS, 0x21, n], `Text Size: ${size} (GS ! 0x${n.toString(16).padStart(2, '0')})`);
  }

  setInvert(enable = true): this {
    const n = enable ? 1 : 0;
    return this.addBytes([GS, 0x42, n], `Invert Print ${enable ? 'ON' : 'OFF'}`);
  }

  text(str?: string): this {
    if (!str) return this;
    const bytes = this.encoder.encode(str);
    return this.addBytes(bytes, `Text: "${str}"`);
  }

  textLine(str = ''): this {
    if (str) {
      this.text(str);
    }
    return this.feed(1);
  }

  feed(lines = 1): this {
    if (lines <= 0) return this;
    if (lines === 1) {
      return this.addBytes([LF], 'Line Feed (LF)');
    }
    return this.addBytes([ESC, 0x64, Math.min(lines, 255)], `Feed ${lines} lines (ESC d ${lines})`);
  }

  divider(char = '-', length: number | null = null): this {
    const len = length || this.paperWidth;
    const lineStr = char.repeat(len);
    return this.textLine(lineStr);
  }

  row(left?: string, right?: string, fillChar = ' '): this {
    const totalWidth = this.paperWidth;
    const leftStr = String(left || '');
    const rightStr = String(right || '');
    const spacesNeeded = Math.max(1, totalWidth - (leftStr.length + rightStr.length));
    const rowLine = leftStr + fillChar.repeat(spacesNeeded) + rightStr;
    return this.textLine(rowLine);
  }

  rasterBitImage(bitmapData: Uint8Array, widthDots: number, heightDots: number): this {
    const widthBytes = Math.ceil(widthDots / 8);
    const xL = widthBytes % 256;
    const xH = Math.floor(widthBytes / 256);
    const yL = heightDots % 256;
    const yH = Math.floor(heightDots / 256);

    const header = [GS, 0x76, 0x30, 0x00, xL, xH, yL, yH];
    const payload = new Uint8Array(header.length + bitmapData.length);
    payload.set(header, 0);
    payload.set(bitmapData, header.length);

    this.addBytes(payload, `Raster Bit Image: ${widthDots}x${heightDots} dots (${bitmapData.length} bytes)`);
    this.feed(1);
    return this;
  }

  qrCodeRaster(data?: string, options: QRCodeOptions = {}): this {
    if (!data) return this;
    const { moduleSize = 5, align = 'center' } = options;

    const qrBitmap = generateQRBitmap(data, moduleSize);
    if (align) this.setAlign(align);
    this.rasterBitImage(qrBitmap.data, qrBitmap.width, qrBitmap.height);
    return this;
  }

  qrCodeNative(data?: string, options: QRCodeOptions = {}): this {
    if (!data) return this;
    const { size = 6, ecc = 'M', align = 'center' } = options;

    if (align) this.setAlign(align);

    const dataBytes = this.encoder.encode(data);
    const dataLen = dataBytes.length + 3; // +3 for pL pH fn
    const pL = dataLen % 256;
    const pH = Math.floor(dataLen / 256);

    const eccMap: Record<string, number> = { L: 48, M: 49, Q: 50, H: 51 };
    const eccVal = eccMap[ecc.toUpperCase()] || 49;

    this.addBytes([GS, 0x28, 0x6b, 0x04, 0x00, 0x31, 0x41, 0x32, 0x00], 'QR Code: Set Model 2');

    const clampedSize = Math.max(1, Math.min(16, size));
    this.addBytes([GS, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x43, clampedSize], `QR Code: Set Module Size (${clampedSize})`);

    this.addBytes([GS, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x45, eccVal], `QR Code: Set Error Correction (${ecc.toUpperCase()})`);

    const storeHeader = [GS, 0x28, 0x6b, pL, pH, 0x31, 0x50, 0x30];
    const fullStorePayload = new Uint8Array(storeHeader.length + dataBytes.length);
    fullStorePayload.set(storeHeader, 0);
    fullStorePayload.set(dataBytes, storeHeader.length);
    this.addBytes(fullStorePayload, `QR Code: Store Data (${data.length} chars)`);

    this.addBytes([GS, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x51, 0x30], 'QR Code: Render & Print Symbol');

    this.feed(1);
    return this;
  }

  qrCode(data?: string, options: QRCodeOptions = {}): this {
    if (this.qrMode === 'raster') {
      return this.qrCodeRaster(data, options);
    }
    return this.qrCodeNative(data, options);
  }

  barcode(data?: string, options: BarcodeOptions = {}): this {
    if (!data) return this;
    const { type = 'CODE128', height = 64, width = 2, hri = true, align = 'center' } = options;

    if (align) this.setAlign(align);

    this.addBytes([GS, 0x68, Math.min(255, height)], `Barcode: Set Height (${height})`);
    this.addBytes([GS, 0x77, Math.max(2, Math.min(6, width))], `Barcode: Set Module Width (${width})`);
    this.addBytes([GS, 0x48, hri ? 0x02 : 0x00], `Barcode: HRI Text ${hri ? 'Below' : 'None'}`);

    const cleanData = data.trim();
    const typeUpper = type.toUpperCase();

    if (typeUpper === 'CODE128') {
      const encoded = this.encoder.encode(`{B${cleanData}`);
      this.addBytes([GS, 0x6b, 0x49, encoded.length, ...encoded], `Barcode CODE128: "${cleanData}"`);
    } else if (typeUpper === 'EAN13') {
      const encoded = this.encoder.encode(cleanData.slice(0, 13));
      this.addBytes([GS, 0x6b, 0x43, encoded.length, ...encoded], `Barcode EAN13: "${cleanData}"`);
    } else {
      const encoded = this.encoder.encode(cleanData);
      this.addBytes([GS, 0x6b, 0x45, encoded.length, ...encoded], `Barcode CODE39: "${cleanData}"`);
    }

    this.feed(1);
    return this;
  }

  feedToLabel(): this {
    this.feed(2);
    return this.addBytes([FF], 'Form Feed (FF 0x0C): Advance to Next Label Gap/Mark');
  }

  cut(cutType = 'full'): this {
    this.feed(3);
    if (cutType === 'partial') {
      return this.addBytes([GS, 0x56, 0x01], 'Partial Paper Cut (GS V 0x01)');
    }
    return this.addBytes([GS, 0x56, 0x00], 'Full Paper Cut (GS V 0x00)');
  }

  compileFromAST(parsedAst: ParsedAst, printOptions: PrintOptions = {}): this {
    const protocol = printOptions.protocol || this.protocol || 'escpos';
    if (protocol === 'tspl') {
      return this.compileTSPLFromAST(parsedAst, printOptions);
    }

    this.reset();
    this.init();

    const mediaType = printOptions.mediaType || (parsedAst.mediaType as ESCPOSBuilderOptions['mediaType']) || this.mediaType;
    this.qrMode = printOptions.qrMode || this.qrMode || 'auto';

    const labelWidthMm = printOptions.labelWidthMm || parsedAst.widthMm;
    if (labelWidthMm) {
      this.paperWidth = Math.max(16, Math.floor((labelWidthMm * 8) / 12));
    } else {
      this.paperWidth = printOptions.paperWidth || this.paperWidth;
    }

    const commands = parsedAst.commands || [];

    for (const cmd of commands) {
      switch (cmd.type) {
        case 'text':
          if (cmd.align) this.setAlign(cmd.align);
          this.setBold(Boolean(cmd.bold));
          this.setUnderline(Boolean(cmd.underline));
          this.setSize((cmd.size as string) || 'normal');
          if (cmd.lineFeed) {
            this.textLine(cmd.text);
          } else {
            this.text(cmd.text);
          }
          break;

        case 'row':
          this.setAlign('left');
          this.setBold(Boolean(cmd.bold));
          this.setSize('normal');
          this.row(cmd.left, cmd.right);
          break;

        case 'divider':
          this.setAlign(cmd.align || 'center');
          this.divider(cmd.char || '-', cmd.length || this.paperWidth);
          break;

        case 'qr':
          this.qrCode(cmd.content, { size: cmd.size ? Number(cmd.size) : 6, ecc: cmd.ecc || 'M', align: (cmd.align as QRCodeOptions['align']) || 'center' });
          break;

        case 'barcode':
          this.barcode(cmd.content, {
            type: cmd.barcodeType || 'CODE128',
            height: cmd.height || 64,
            width: cmd.width || 2,
            hri: cmd.hri !== false,
            align: (cmd.align as BarcodeOptions['align']) || 'center'
          });
          break;

        case 'feed':
          this.feed(cmd.lines || 1);
          break;

        case 'cut':
          this.cut(cmd.cutType || 'full');
          break;
      }
    }

    if (mediaType === 'gap' || mediaType === 'blackmark') {
      this.feed(2);
      this.feedToLabel();
    } else {
      const cutMode = printOptions.cutMode || 'none';
      if (cutMode !== 'none') {
        this.cut(cutMode);
      } else {
        this.feed(3);
      }
    }

    return this;
  }

  compileTSPLFromAST(parsedAst: ParsedAst, printOptions: PrintOptions = {}): this {
    this.reset();

    const widthMm = printOptions.labelWidthMm || parsedAst.widthMm || 50;
    const heightMm = printOptions.labelHeightMm || parsedAst.heightMm || 50;
    const gapMm = printOptions.gapMm || parsedAst.gapMm || 2;

    let tspl = `SIZE ${widthMm} mm, ${heightMm} mm\r\n`;
    tspl += `GAP ${gapMm} mm, 0 mm\r\n`;
    tspl += `SPEED 4\r\n`;
    tspl += `DENSITY 8\r\n`;
    tspl += `DIRECTION 1\r\n`;
    tspl += `CLS\r\n`;

    let yPos = 20; // in dots (8 dots = 1 mm)
    const commands = parsedAst.commands || [];

    for (const cmd of commands) {
      if (cmd.type === 'text') {
        const font = (cmd.size as string) === 'double' ? '4' : (cmd.size as string) === 'double-height' ? '3' : '2';
        let xPos = 20;
        if (cmd.align === 'center') xPos = Math.max(10, Math.floor((widthMm * 8) / 2 - (cmd.text?.length || 0) * 10));
        tspl += `TEXT ${xPos},${yPos},"${font}",0,1,1,"${(cmd.text || '').replace(/"/g, '')}"\r\n`;
        yPos += (cmd.size as string) === 'double' ? 45 : 30;
      } else if (cmd.type === 'row') {
        tspl += `TEXT 20,${yPos},"2",0,1,1,"${(cmd.left || '').replace(/"/g, '')}"\r\n`;
        const rightX = Math.max(100, Math.floor(widthMm * 8 - (cmd.right || '').length * 14 - 20));
        tspl += `TEXT ${rightX},${yPos},"2",0,1,1,"${(cmd.right || '').replace(/"/g, '')}"\r\n`;
        yPos += 30;
      } else if (cmd.type === 'divider') {
        tspl += `BAR 20,${yPos},${Math.floor(widthMm * 8 - 40)},2\r\n`;
        yPos += 15;
      } else if (cmd.type === 'qr') {
        const qrX = Math.max(20, Math.floor((widthMm * 8) / 2 - 60));
        tspl += `QRCODE ${qrX},${yPos},M,4,A,0,"${(cmd.content || '').replace(/"/g, '')}"\r\n`;
        yPos += 130;
      } else if (cmd.type === 'barcode') {
        const bcX = 20;
        tspl += `BARCODE ${bcX},${yPos},"128",50,1,0,2,2,"${(cmd.content || '').replace(/"/g, '')}"\r\n`;
        yPos += 70;
      } else if (cmd.type === 'feed') {
        yPos += (cmd.lines || 1) * 25;
      }
    }

    tspl += `PRINT 1,1\r\n`;

    const bytes = this.encoder.encode(tspl);
    this.addBytes(bytes, `TSPL Script: ${widthMm}x${heightMm}mm (${bytes.length} bytes)`);
    return this;
  }

  compileRawTSPL(rawTSPL: string): this {
    this.reset();

    const normalized = rawTSPL.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    const lines = normalized.split('\n').filter((l) => l.trim().length > 0);
    const tspl = lines.join('\r\n') + '\r\n';

    const bytes = this.encoder.encode(tspl);
    this.addBytes(bytes, `Raw XPML/TSPL Passthrough (${bytes.length} bytes)`);

    let offset = 0;
    for (const line of lines) {
      const lineBytes = this.encoder.encode(line + '\r\n');
      const hexStr = Array.from(lineBytes)
        .slice(0, 16)
        .map((b) => b.toString(16).padStart(2, '0').toUpperCase())
        .join(' ');
      this.annotations.push({
        offset,
        length: lineBytes.length,
        hex: hexStr + (lineBytes.length > 16 ? ' …' : ''),
        description: `TSPL: ${line}`
      });
      offset += lineBytes.length;
    }

    return this;
  }

  getBytes(): Uint8Array {
    return new Uint8Array(this.buffer);
  }

  getHexString(): string {
    return Array.from(this.buffer)
      .map((b) => b.toString(16).padStart(2, '0').toUpperCase())
      .join(' ');
  }

  getChunks(chunkSize = 20): Uint8Array[] {
    const bytes = this.getBytes();
    const chunks: Uint8Array[] = [];
    for (let i = 0; i < bytes.length; i += chunkSize) {
      chunks.push(bytes.slice(i, i + chunkSize));
    }
    return chunks;
  }

  getAnnotations(): HexAnnotation[] {
    return this.annotations;
  }
}
