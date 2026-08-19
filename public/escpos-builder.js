/**
 * ESC/POS & TSPL Dual Command Generator for Thermal Receipt & Label Printers
 * Optimized for Scanlife / Xprinter XP-Q600, POS-58, POS-80, and standard thermal label/receipt printers.
 */

(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.ESCPOSBuilder = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {

  // Standard ESC/POS Control Characters
  const NUL = 0x00;
  const LF  = 0x0A;
  const FF  = 0x0C; // Form Feed (Advances to next label gap/mark on label printers)
  const CR  = 0x0D;
  const ESC = 0x1B;
  const GS  = 0x1D;

  class ESCPOSBuilder {
    constructor(options = {}) {
      this.buffer = [];
      this.annotations = []; // For debug/hex inspector
      this.paperWidth = options.paperWidth || 48; // 48 chars (80mm / 3-inch) or 32 chars (58mm / 2-inch)
      this.mediaType = options.mediaType || 'continuous'; // 'continuous' | 'gap' | 'blackmark'
      this.protocol = options.protocol || 'escpos'; // 'escpos' | 'tspl'
      this.qrMode = options.qrMode || 'auto'; // 'auto' | 'raster' | 'native'
      this.encoder = new TextEncoder();
    }

    /**
     * Clear the buffer
     */
    reset() {
      this.buffer = [];
      this.annotations = [];
      return this;
    }

    /**
     * Append raw bytes with an optional annotation description
     */
    addBytes(byteArray, description = '') {
      const offset = this.buffer.length;
      for (let i = 0; i < byteArray.length; i++) {
        this.buffer.push(byteArray[i]);
      }
      if (description) {
        const hexStr = Array.from(byteArray).slice(0, 16).map(b => b.toString(16).padStart(2, '0').toUpperCase()).join(' ');
        this.annotations.push({
          offset: offset,
          length: byteArray.length,
          hex: hexStr + (byteArray.length > 16 ? ' …' : ''),
          description: description
        });
      }
      return this;
    }

    /**
     * Initialize printer (ESC @)
     */
    init() {
      return this.addBytes([ESC, 0x40], 'Init / Reset Printer (ESC @)');
    }

    /**
     * Sound buzzer / beep (ESC B n t)
     */
    beep(times = 2, duration = 2) {
      return this.addBytes([ESC, 0x42, times, duration], `Beep / Buzzer (${times} times)`);
    }

    /**
     * Set text alignment (ESC a n)
     * @param {'left'|'center'|'right'} align 
     */
    setAlign(align) {
      let n = 0;
      if (align === 'center' || align === 1) n = 1;
      else if (align === 'right' || align === 2) n = 2;
      return this.addBytes([ESC, 0x61, n], `Set Align: ${align.toUpperCase()} (ESC a ${n})`);
    }

    /**
     * Emphasize / Bold mode (ESC E n)
     * @param {boolean} enable 
     */
    setBold(enable = true) {
      const n = enable ? 1 : 0;
      return this.addBytes([ESC, 0x45, n], `Bold ${enable ? 'ON' : 'OFF'} (ESC E ${n})`);
    }

    /**
     * Underline mode (ESC - n)
     * @param {boolean|number} mode - true/1 = 1-dot, 2 = 2-dot, false/0 = off
     */
    setUnderline(mode = true) {
      const n = mode === 2 ? 2 : (mode ? 1 : 0);
      return this.addBytes([ESC, 0x2D, n], `Underline ${n > 0 ? 'ON' : 'OFF'} (ESC - ${n})`);
    }

    /**
     * Set font size multiplier (GS ! n)
     * @param {'normal'|'double-width'|'double-height'|'double'} size 
     */
    setSize(size) {
      let n = 0x00;
      if (size === 'double-height' || size === 'tall') n = 0x01;
      else if (size === 'double-width' || size === 'wide') n = 0x10;
      else if (size === 'double' || size === 'large' || size === '2x') n = 0x11;
      return this.addBytes([GS, 0x21, n], `Text Size: ${size} (GS ! 0x${n.toString(16).padStart(2, '0')})`);
    }

    /**
     * Invert print mode (white text on black) (GS B n)
     */
    setInvert(enable = true) {
      const n = enable ? 1 : 0;
      return this.addBytes([GS, 0x42, n], `Invert Print ${enable ? 'ON' : 'OFF'}`);
    }

    /**
     * Print text string
     */
    text(str) {
      if (!str) return this;
      const bytes = this.encoder.encode(str);
      return this.addBytes(bytes, `Text: "${str}"`);
    }

    /**
     * Print text string followed by newline (LF)
     */
    textLine(str = '') {
      if (str) {
        this.text(str);
      }
      return this.feed(1);
    }

    /**
     * Feed n lines (ESC d n or LF)
     */
    feed(lines = 1) {
      if (lines <= 0) return this;
      if (lines === 1) {
        return this.addBytes([LF], 'Line Feed (LF)');
      }
      return this.addBytes([ESC, 0x64, Math.min(lines, 255)], `Feed ${lines} lines (ESC d ${lines})`);
    }

    /**
     * Print a full-width divider line
     */
    divider(char = '-', length = null) {
      const len = length || this.paperWidth;
      const lineStr = char.repeat(len);
      return this.textLine(lineStr);
    }

    /**
     * Print a two-column row (e.g. "Item name ........ $10.00")
     */
    row(left, right, fillChar = ' ') {
      const totalWidth = this.paperWidth;
      const leftStr = String(left || '');
      const rightStr = String(right || '');
      const spacesNeeded = Math.max(1, totalWidth - (leftStr.length + rightStr.length));
      const rowLine = leftStr + fillChar.repeat(spacesNeeded) + rightStr;
      return this.textLine(rowLine);
    }

    /**
     * ESC/POS Raster Bit Image (GS v 0)
     * Universally supported on 100% of thermal printers for graphics and QR codes.
     * @param {Uint8Array} bitmapData - 1-bit packed monochrome pixels (1=black, 0=white)
     * @param {number} widthDots - Image width in dots/pixels
     * @param {number} heightDots - Image height in dots/pixels
     */
    rasterBitImage(bitmapData, widthDots, heightDots) {
      const widthBytes = Math.ceil(widthDots / 8);
      const xL = widthBytes % 256;
      const xH = Math.floor(widthBytes / 256);
      const yL = heightDots % 256;
      const yH = Math.floor(heightDots / 256);

      // GS v 0 0 xL xH yL yH d1...dk
      const header = [GS, 0x76, 0x30, 0x00, xL, xH, yL, yH];
      const payload = new Uint8Array(header.length + bitmapData.length);
      payload.set(header, 0);
      payload.set(bitmapData, header.length);

      this.addBytes(payload, `Raster Bit Image: ${widthDots}x${heightDots} dots (${bitmapData.length} bytes)`);
      this.feed(1);
      return this;
    }

    /**
     * Render QR code as Universal Raster Bitmap (GS v 0)
     * @param {string} data 
     * @param {Object} options - { moduleSize: 4..8, align: 'center' }
     */
    qrCodeRaster(data, options = {}) {
      if (!data) return this;
      const { moduleSize = 5, align = 'center' } = options;

      if (typeof QRCanvasRenderer !== 'undefined' && typeof QRCanvasRenderer.generateQRBitmap === 'function') {
        const qrBitmap = QRCanvasRenderer.generateQRBitmap(data, moduleSize);
        if (align) this.setAlign(align);
        this.rasterBitImage(qrBitmap.data, qrBitmap.width, qrBitmap.height);
      } else {
        // Fallback to native ESC/POS QR
        this.qrCodeNative(data, options);
      }
      return this;
    }

    /**
     * Native ESC/POS QR Code (GS ( k)
     * @param {string} data - Content for QR code
     * @param {Object} options - { size: 1-16 (default 6), ecc: 'L'|'M'|'Q'|'H', align: 'center' }
     */
    qrCodeNative(data, options = {}) {
      if (!data) return this;
      const { size = 6, ecc = 'M', align = 'center' } = options;

      if (align) this.setAlign(align);

      const dataBytes = this.encoder.encode(data);
      const dataLen = dataBytes.length + 3; // +3 for pL pH fn
      const pL = dataLen % 256;
      const pH = Math.floor(dataLen / 256);

      // ECC mapping: 48=L (7%), 49=M (15%), 50=Q (25%), 51=H (30%)
      const eccMap = { L: 48, M: 49, Q: 50, H: 51 };
      const eccVal = eccMap[ecc.toUpperCase()] || 49;

      // 1. Select Model: Model 2 (1D 28 6B 04 00 31 41 32 00)
      this.addBytes([GS, 0x28, 0x6B, 0x04, 0x00, 0x31, 0x41, 0x32, 0x00], 'QR Code: Set Model 2');

      // 2. Set Module Size: (1D 28 6B 03 00 31 43 <size>)
      const clampedSize = Math.max(1, Math.min(16, size));
      this.addBytes([GS, 0x28, 0x6B, 0x03, 0x00, 0x31, 0x43, clampedSize], `QR Code: Set Module Size (${clampedSize})`);

      // 3. Set Error Correction Level: (1D 28 6B 03 00 31 45 <ecc>)
      this.addBytes([GS, 0x28, 0x6B, 0x03, 0x00, 0x31, 0x45, eccVal], `QR Code: Set Error Correction (${ecc.toUpperCase()})`);

      // 4. Store Data in QR Buffer: (1D 28 6B pL pH 31 50 30 <data>)
      const storeHeader = [GS, 0x28, 0x6B, pL, pH, 0x31, 0x50, 0x30];
      const fullStorePayload = new Uint8Array(storeHeader.length + dataBytes.length);
      fullStorePayload.set(storeHeader, 0);
      fullStorePayload.set(dataBytes, storeHeader.length);
      this.addBytes(fullStorePayload, `QR Code: Store Data (${data.length} chars)`);

      // 5. Print QR Symbol: (1D 28 6B 03 00 31 51 30)
      this.addBytes([GS, 0x28, 0x6B, 0x03, 0x00, 0x31, 0x51, 0x30], 'QR Code: Render & Print Symbol');

      this.feed(1);
      return this;
    }

    /**
     * QR Code dispatcher
     */
    qrCode(data, options = {}) {
      if (this.qrMode === 'raster') {
        return this.qrCodeRaster(data, options);
      }
      return this.qrCodeNative(data, options);
    }

    /**
     * Native ESC/POS Barcode (GS k)
     * @param {string} data - Barcode value
     * @param {Object} options - { type: 'CODE128'|'EAN13'|'CODE39', height: 64, width: 2, hri: true, align: 'center' }
     */
    barcode(data, options = {}) {
      if (!data) return this;
      const { type = 'CODE128', height = 64, width = 2, hri = true, align = 'center' } = options;

      if (align) this.setAlign(align);

      // Set Barcode Height: GS h <n: 1-255>
      this.addBytes([GS, 0x68, Math.min(255, height)], `Barcode: Set Height (${height})`);

      // Set Barcode Width: GS w <n: 2-6>
      this.addBytes([GS, 0x77, Math.max(2, Math.min(6, width))], `Barcode: Set Module Width (${width})`);

      // Set HRI (Human Readable Interpretation) text position: GS H <0=none, 2=below>
      this.addBytes([GS, 0x48, hri ? 0x02 : 0x00], `Barcode: HRI Text ${hri ? 'Below' : 'None'}`);

      // Encode Barcode data
      const cleanData = data.trim();
      const typeUpper = type.toUpperCase();

      if (typeUpper === 'CODE128') {
        // CODE128 (Format B): GS k 73 <length> {B <data>
        const encoded = this.encoder.encode(`{B${cleanData}`);
        this.addBytes([GS, 0x6B, 0x49, encoded.length, ...encoded], `Barcode CODE128: "${cleanData}"`);
      } else if (typeUpper === 'EAN13') {
        const encoded = this.encoder.encode(cleanData.slice(0, 13));
        this.addBytes([GS, 0x6B, 0x43, encoded.length, ...encoded], `Barcode EAN13: "${cleanData}"`);
      } else {
        // Fallback CODE39
        const encoded = this.encoder.encode(cleanData);
        this.addBytes([GS, 0x6B, 0x45, encoded.length, ...encoded], `Barcode CODE39: "${cleanData}"`);
      }

      this.feed(1);
      return this;
    }

    /**
     * Feed to Next Label Gap / Black Mark
     */
    feedToLabel() {
      // Form Feed (0x0C) advances to next gap, feed 3 lines pushes past print head
      this.feed(2);
      return this.addBytes([FF], 'Form Feed (FF 0x0C): Advance to Next Label Gap/Mark');
    }

    /**
     * Cut Paper
     * @param {'full'|'partial'} cutType 
     */
    cut(cutType = 'full') {
      this.feed(3);
      if (cutType === 'partial') {
        return this.addBytes([GS, 0x56, 0x01], 'Partial Paper Cut (GS V 0x01)');
      }
      return this.addBytes([GS, 0x56, 0x00], 'Full Paper Cut (GS V 0x00)');
    }

    /**
     * Compile parsed XML AST into ESC/POS byte sequence
     * @param {Object} parsedAst - From ThermalXMLParser.parse(...)
     * @param {Object} printOptions - { cutMode, paperWidth, mediaType, qrMode, protocol }
     */
    compileFromAST(parsedAst, printOptions = {}) {
      const protocol = printOptions.protocol || this.protocol || 'escpos';
      if (protocol === 'tspl') {
        return this.compileTSPLFromAST(parsedAst, printOptions);
      }

      this.reset();
      this.init();

      const mediaType = printOptions.mediaType || parsedAst.mediaType || this.mediaType;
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
            this.setSize(cmd.size || 'normal');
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
            this.qrCode(cmd.content, {
              size: cmd.size || 6,
              ecc: cmd.ecc || 'M',
              align: cmd.align || 'center'
            });
            break;

          case 'barcode':
            this.barcode(cmd.content, {
              type: cmd.barcodeType || 'CODE128',
              height: cmd.height || 64,
              width: cmd.width || 2,
              hri: cmd.hri !== false,
              align: cmd.align || 'center'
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

      // Final media completion - always feed at least 3 lines to ensure the printhead buffer flushes and clears the tear bar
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

    /**
     * Compile parsed XML AST into TSPL byte sequence (for dedicated label printers)
     */
    compileTSPLFromAST(parsedAst, printOptions = {}) {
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
          const font = cmd.size === 'double' ? '4' : (cmd.size === 'double-height' ? '3' : '2');
          let xPos = 20;
          if (cmd.align === 'center') xPos = Math.max(10, Math.floor((widthMm * 8) / 2 - (cmd.text.length * 10)));
          tspl += `TEXT ${xPos},${yPos},"${font}",0,1,1,"${cmd.text.replace(/"/g, '')}"\r\n`;
          yPos += cmd.size === 'double' ? 45 : 30;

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
          tspl += `QRCODE ${qrX},${yPos},M,4,A,0,"${cmd.content.replace(/"/g, '')}"\r\n`;
          yPos += 130;

        } else if (cmd.type === 'barcode') {
          const bcX = 20;
          tspl += `BARCODE ${bcX},${yPos},"128",50,1,0,2,2,"${cmd.content.replace(/"/g, '')}"\r\n`;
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

    /**
     * Compile raw TSPL/XPML script directly to bytes (passthrough — no AST transformation).
     * Normalizes line endings to \r\n as required by TSPL printers.
     * @param {string} rawTSPL - Raw TSPL command string from <xpml> block
     */
    compileRawTSPL(rawTSPL) {
      this.reset();

      // Normalize line endings to \r\n (TSPL requirement)
      let normalized = rawTSPL.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
      // Ensure each line ends with \r\n
      const lines = normalized.split('\n').filter(l => l.trim().length > 0);
      const tspl = lines.join('\r\n') + '\r\n';

      const bytes = this.encoder.encode(tspl);
      this.addBytes(bytes, `Raw XPML/TSPL Passthrough (${bytes.length} bytes)`);

      // Also annotate individual TSPL commands for hex inspector
      let offset = 0;
      for (const line of lines) {
        const lineBytes = this.encoder.encode(line + '\r\n');
        const hexStr = Array.from(lineBytes).slice(0, 16).map(b => b.toString(16).padStart(2, '0').toUpperCase()).join(' ');
        this.annotations.push({
          offset: offset,
          length: lineBytes.length,
          hex: hexStr + (lineBytes.length > 16 ? ' …' : ''),
          description: `TSPL: ${line}`
        });
        offset += lineBytes.length;
      }

      return this;
    }

    /**
     * Get compiled binary buffer as Uint8Array
     * @returns {Uint8Array}
     */
    getBytes() {
      return new Uint8Array(this.buffer);
    }

    /**
     * Get Hex string representation
     */
    getHexString() {
      return Array.from(this.buffer)
        .map(b => b.toString(16).padStart(2, '0').toUpperCase())
        .join(' ');
    }

    /**
     * Split bytes into BLE-friendly chunks (e.g. 20 bytes per chunk)
     * @param {number} chunkSize 
     * @returns {Array<Uint8Array>}
     */
    getChunks(chunkSize = 20) {
      const bytes = this.getBytes();
      const chunks = [];
      for (let i = 0; i < bytes.length; i += chunkSize) {
        chunks.push(bytes.slice(i, i + chunkSize));
      }
      return chunks;
    }

    /**
     * Get human readable annotations for UI inspection
     */
    getAnnotations() {
      return this.annotations;
    }
  }

  return ESCPOSBuilder;
});

