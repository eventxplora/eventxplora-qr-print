/**
 * XML/XPML parser for thermal printing.
 * Supports both:
 * 1. Generic recursive text extraction (document order, 1 line per text node)
 * 2. Structured thermal markup for rich receipts & labels (<qr>, <barcode>, <bold>, <align>, <table>, <cut/>, <feed/>)
 * 3. Raw TSPL/XPML script parsing (SIZE, GAP, DIRECTION, TEXT, QRCODE, BARCODE, BAR, BOX, REVERSE)
 *
 * Ported from legacy public/xml-parser.js. Browser-only (relies on the global
 * DOMParser — this module is always used from client components).
 */

export interface PrintCommand {
  type: 'text' | 'row' | 'divider' | 'feed' | 'cut' | 'qr' | 'barcode' | 'reverse' | 'box' | 'bar';
  text?: string;
  align?: 'left' | 'center' | 'right' | string;
  bold?: boolean;
  underline?: boolean;
  size?: string | number;
  lineFeed?: boolean;
  left?: string;
  right?: string;
  char?: string;
  length?: number;
  lines?: number;
  cutType?: string;
  content?: string;
  ecc?: string;
  mode?: string;
  barcodeType?: string;
  height?: number;
  width?: number;
  hri?: boolean;
  x?: number;
  y?: number;
  thickness?: number;
  font?: string;
  xMul?: number;
  yMul?: number;
  rotation?: number;
  _tsplX?: number;
  _tsplY?: number;
  _tsplFont?: string;
}

export interface XPMLStats {
  textCount: number;
  qrCount: number;
  barcodeCount: number;
  barCount: number;
  reverseCount: number;
  boxCount: number;
}

export interface XPMLParseResult {
  widthMm: number;
  heightMm: number;
  gapMm: number;
  direction: number;
  commands: PrintCommand[];
  stats: XPMLStats;
  rawTSPL: string;
}

export interface ParsedAst {
  rootTag: string;
  mediaType: string;
  isXPML: boolean;
  rawTSPL?: string;
  widthMm: number | null;
  heightMm: number | null;
  gapMm?: number;
  direction?: number;
  genericLines: string[];
  commands: PrintCommand[];
  stats?: XPMLStats;
  title: string;
}

export interface ParseOptions {
  parseMode?: 'smart' | 'generic';
  defaultAlign?: string;
}

const ELEMENT_NODE = 1;
const TEXT_NODE = 3;

export function extractGenericTextNodes(node: Node | null, lines: string[] = []): string[] {
  if (!node) return lines;

  if (node.nodeType === TEXT_NODE) {
    const trimmed = (node.nodeValue || '').trim();
    if (trimmed.length > 0) {
      lines.push(trimmed);
    }
  } else if (node.nodeType === ELEMENT_NODE) {
    const tagName = ((node as Element).tagName || '').toLowerCase();
    if (tagName === 'br' || tagName === 'feed') {
      lines.push('');
    } else if (tagName === 'divider' || tagName === 'line') {
      lines.push('--------------------------------');
    }

    const children = node.childNodes || [];
    for (let i = 0; i < children.length; i++) {
      extractGenericTextNodes(children[i], lines);
    }
  }
  return lines;
}

export function parseXMLStringToDOM(xmlString: string): Document {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlString, 'text/xml');
  const parserError = doc.querySelector ? doc.querySelector('parsererror') : null;
  if (parserError) {
    throw new Error('XML Parse Error: ' + (parserError.textContent || '').trim());
  }
  return doc;
}

function getChildren(element: Element | null): Element[] {
  if (!element) return [];
  if (element.children && element.children.length !== undefined) {
    return Array.from(element.children);
  }
  const result: Element[] = [];
  const nodes = element.childNodes || [];
  for (let i = 0; i < nodes.length; i++) {
    if (nodes[i].nodeType === ELEMENT_NODE) {
      result.push(nodes[i] as Element);
    }
  }
  return result;
}

function findChildByTag(element: Element, tagNames: string | string[]): Element | undefined {
  const list = getChildren(element);
  const tags = Array.isArray(tagNames) ? tagNames.map((t) => t.toLowerCase()) : [tagNames.toLowerCase()];
  return list.find((child) => tags.includes((child.tagName || '').toLowerCase()));
}

interface ParseContext {
  align?: string;
  bold?: boolean;
  underline?: boolean;
  size?: string;
}

export function parseElementToCommands(
  element: Element | null,
  context: ParseContext = {},
  commands: PrintCommand[] = []
): PrintCommand[] {
  if (!element || element.nodeType !== ELEMENT_NODE) return commands;

  const tag = (element.tagName || '').toLowerCase();
  const currentAlign = element.getAttribute ? element.getAttribute('align') || context.align || 'left' : context.align || 'left';
  const isBold = (element.getAttribute && element.getAttribute('bold') === 'true') || tag === 'b' || tag === 'strong' || context.bold || false;
  const isUnderline = (element.getAttribute && element.getAttribute('underline') === 'true') || tag === 'u' || context.underline || false;
  const fontSize = (element.getAttribute && element.getAttribute('size')) || context.size || 'normal';

  const children = getChildren(element);
  const textContent = (element.textContent || '').trim();

  switch (tag) {
    case 'receipt':
    case 'label':
    case 'document':
    case 'root':
    case 'body':
      for (let i = 0; i < children.length; i++) {
        parseElementToCommands(children[i], { align: currentAlign, bold: isBold, underline: isUnderline, size: fontSize }, commands);
      }
      break;

    case 'title':
    case 'header':
    case 'h1':
      commands.push({
        type: 'text',
        text: textContent,
        align: (element.getAttribute && element.getAttribute('align')) || 'center',
        bold: true,
        size: 'double',
        lineFeed: true
      });
      break;

    case 'subtitle':
    case 'h2':
      commands.push({
        type: 'text',
        text: textContent,
        align: (element.getAttribute && element.getAttribute('align')) || 'center',
        bold: true,
        size: 'double-height',
        lineFeed: true
      });
      break;

    case 'p':
    case 'line':
    case 'text':
    case 'span':
      commands.push({
        type: 'text',
        text: textContent,
        align: currentAlign,
        bold: isBold,
        underline: isUnderline,
        size: fontSize,
        lineFeed: true
      });
      break;

    case 'center':
      for (let i = 0; i < children.length; i++) {
        parseElementToCommands(children[i], { ...context, align: 'center' }, commands);
      }
      if (children.length === 0 && textContent) {
        commands.push({ type: 'text', text: textContent, align: 'center', bold: isBold, underline: isUnderline, size: fontSize, lineFeed: true });
      }
      break;

    case 'right':
      for (let i = 0; i < children.length; i++) {
        parseElementToCommands(children[i], { ...context, align: 'right' }, commands);
      }
      if (children.length === 0 && textContent) {
        commands.push({ type: 'text', text: textContent, align: 'right', bold: isBold, underline: isUnderline, size: fontSize, lineFeed: true });
      }
      break;

    case 'divider':
    case 'hr':
    case 'separator': {
      const char = (element.getAttribute && element.getAttribute('char')) || '-';
      const length = parseInt((element.getAttribute && element.getAttribute('length')) || '', 10) || 32;
      commands.push({ type: 'divider', char, length, align: 'center' });
      break;
    }

    case 'feed':
    case 'br': {
      const lines = parseInt((element.getAttribute && (element.getAttribute('lines') || element.getAttribute('count'))) || '1', 10);
      commands.push({ type: 'feed', lines: Math.max(1, lines) });
      break;
    }

    case 'cut': {
      const cutType = (element.getAttribute && element.getAttribute('type')) || 'full';
      commands.push({ type: 'cut', cutType });
      break;
    }

    case 'qr':
    case 'qrcode': {
      const qrContent = textContent;
      const qrSize = parseInt((element.getAttribute && element.getAttribute('size')) || '6', 10);
      const qrEcc = (element.getAttribute && (element.getAttribute('ecc') || element.getAttribute('level'))) || 'M';
      const qrAlign = (element.getAttribute && element.getAttribute('align')) || 'center';
      if (qrContent) {
        commands.push({ type: 'qr', content: qrContent, size: qrSize, ecc: qrEcc, align: qrAlign } as PrintCommand);
      }
      break;
    }

    case 'barcode': {
      const barcodeContent = textContent;
      const barcodeType = ((element.getAttribute && element.getAttribute('type')) || 'CODE128').toUpperCase();
      const barcodeHeight = parseInt((element.getAttribute && element.getAttribute('height')) || '64', 10);
      const barcodeWidth = parseInt((element.getAttribute && element.getAttribute('width')) || '2', 10);
      const barcodeHri = (element.getAttribute && element.getAttribute('hri')) !== 'none';
      const barcodeAlign = (element.getAttribute && element.getAttribute('align')) || 'center';
      if (barcodeContent) {
        commands.push({
          type: 'barcode',
          content: barcodeContent,
          barcodeType,
          height: barcodeHeight,
          width: barcodeWidth,
          hri: barcodeHri,
          align: barcodeAlign
        });
      }
      break;
    }

    case 'table':
    case 'items':
      for (let i = 0; i < children.length; i++) {
        parseElementToCommands(children[i], context, commands);
      }
      break;

    case 'row':
    case 'item': {
      let leftText = (element.getAttribute && (element.getAttribute('name') || element.getAttribute('label') || element.getAttribute('desc') || element.getAttribute('left'))) || '';
      let rightText = (element.getAttribute && (element.getAttribute('price') || element.getAttribute('value') || element.getAttribute('amount') || element.getAttribute('right'))) || '';

      const nameEl = findChildByTag(element, ['name', 'label', 'desc', 'left']);
      const priceEl = findChildByTag(element, ['price', 'value', 'amount', 'right']);

      if (nameEl) leftText = (nameEl.textContent || '').trim();
      if (priceEl && priceEl !== nameEl) rightText = (priceEl.textContent || '').trim();

      if (!leftText && !rightText && textContent) {
        leftText = textContent;
      }

      commands.push({ type: 'row', left: leftText, right: rightText, bold: isBold });
      break;
    }

    default:
      if (children.length > 0) {
        for (let i = 0; i < children.length; i++) {
          parseElementToCommands(children[i], context, commands);
        }
      } else if (textContent) {
        commands.push({ type: 'text', text: textContent, align: currentAlign, bold: isBold, underline: isUnderline, size: fontSize, lineFeed: true });
      }
      break;
  }

  return commands;
}

export function parseXPMLScript(tsplScript: string): XPMLParseResult {
  let widthMm = 76;
  let heightMm = 50;
  let gapMm = 2;
  let direction = 1;
  const commands: PrintCommand[] = [];
  const stats: XPMLStats = { textCount: 0, qrCount: 0, barcodeCount: 0, barCount: 0, reverseCount: 0, boxCount: 0 };

  const cleanTSPL = (tsplScript || '').replace(/<\/?(?:xpml|page|end)[^>]*>/gi, '').trim();

  const statements: string[] = [];
  let current = '';
  let inQuote = false;

  for (let i = 0; i < cleanTSPL.length; i++) {
    const char = cleanTSPL[i];
    if (char === '"') {
      inQuote = !inQuote;
      current += char;
    } else if ((char === '\n' || char === '\r') && !inQuote) {
      const trimmed = current.trim();
      if (trimmed.length > 0) {
        statements.push(trimmed);
      }
      current = '';
    } else {
      current += char;
    }
  }
  const lastTrimmed = current.trim();
  if (lastTrimmed.length > 0) {
    statements.push(lastTrimmed);
  }

  for (const stmt of statements) {
    const sizeMmMatch = stmt.match(/^SIZE\s+([\d.]+)\s*mm\s*,\s*([\d.]+)\s*mm/i);
    if (sizeMmMatch) {
      widthMm = parseFloat(sizeMmMatch[1]);
      heightMm = parseFloat(sizeMmMatch[2]);
      continue;
    }
    const sizeInchMatch = stmt.match(/^SIZE\s+([\d.]+)\s*(?:in|inch)?\s*,\s*([\d.]+)\s*(?:in|inch)?/i);
    if (sizeInchMatch) {
      const w = parseFloat(sizeInchMatch[1]);
      const h = parseFloat(sizeInchMatch[2]);
      widthMm = w <= 10 ? Math.round(w * 25.4 * 10) / 10 : w;
      heightMm = h <= 10 ? Math.round(h * 25.4 * 10) / 10 : h;
      continue;
    }

    const gapMatch = stmt.match(/^GAP\s+([\d.]+)\s*mm/i);
    if (gapMatch) {
      gapMm = parseFloat(gapMatch[1]);
      continue;
    }

    const dirMatch = stmt.match(/^DIRECTION\s+([01])/i);
    if (dirMatch) {
      direction = parseInt(dirMatch[1], 10);
      continue;
    }

    const revMatch = stmt.match(/^REVERSE\s+(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
    if (revMatch) {
      stats.reverseCount++;
      commands.push({
        type: 'reverse',
        x: parseInt(revMatch[1], 10),
        y: parseInt(revMatch[2], 10),
        width: parseInt(revMatch[3], 10),
        height: parseInt(revMatch[4], 10),
        _tsplX: parseInt(revMatch[1], 10),
        _tsplY: parseInt(revMatch[2], 10)
      });
      continue;
    }

    const boxMatch = stmt.match(/^BOX\s+(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
    if (boxMatch) {
      stats.boxCount++;
      const x1 = parseInt(boxMatch[1], 10);
      const y1 = parseInt(boxMatch[2], 10);
      const x2 = parseInt(boxMatch[3], 10);
      const y2 = parseInt(boxMatch[4], 10);
      const thickness = parseInt(boxMatch[5], 10);
      commands.push({
        type: 'box',
        x: x1,
        y: y1,
        width: Math.abs(x2 - x1),
        height: Math.abs(y2 - y1),
        thickness,
        _tsplX: x1,
        _tsplY: y1
      });
      continue;
    }

    const barMatch = stmt.match(/^BAR\s+(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
    if (barMatch) {
      stats.barCount++;
      const barX = parseInt(barMatch[1], 10);
      const barY = parseInt(barMatch[2], 10);
      const barW = parseInt(barMatch[3], 10);
      const barH = parseInt(barMatch[4], 10);
      commands.push({ type: 'bar', x: barX, y: barY, width: barW, height: barH, _tsplX: barX, _tsplY: barY });
      continue;
    }

    // BLOCK x,y,width,height,"font",rotation,x-mul,y-mul,[space,align,[fit,]]"content" — the paragraph
    // sibling of TEXT, with a printer-native alignment (0/1=left, 2=center, 3=right) instead of a
    // manually-computed X. The [space,align,[fit,]] group is optional, so it's matched as a whole.
    const blockMatch = stmt.match(
      /^BLOCK\s+(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*(?:"([^"]+)"|(\w+))\s*,\s*(\d+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*\d+\s*,\s*(\d+)\s*(?:,\s*\d+\s*)?)?\s*,\s*"([\s\S]*)"/i
    );
    if (blockMatch) {
      stats.textCount++;
      const x = parseInt(blockMatch[1], 10);
      const y = parseInt(blockMatch[2], 10);
      const width = parseInt(blockMatch[3], 10);
      const height = parseInt(blockMatch[4], 10);
      const font = blockMatch[5] || blockMatch[6];
      const rotation = parseInt(blockMatch[7], 10);
      const xMul = parseFloat(blockMatch[8]);
      const yMul = parseFloat(blockMatch[9]);
      const alignCode = blockMatch[10] ? parseInt(blockMatch[10], 10) : 0;
      const align = alignCode === 2 ? 'center' : alignCode === 3 ? 'right' : 'left';
      const text = blockMatch[11];
      let size = 'normal';
      if (font === '4' || font === '5' || font.toUpperCase().includes('.TTF') || xMul > 1 || yMul > 1) size = 'double';
      else if (font === '3') size = 'double-height';
      commands.push({
        type: 'text',
        text,
        align,
        bold: font >= '3' || font.toUpperCase().includes('.TTF'),
        font,
        size,
        width,
        height,
        xMul,
        yMul,
        rotation,
        x,
        y,
        lineFeed: true,
        _tsplX: x,
        _tsplY: y,
        _tsplFont: font
      });
      continue;
    }

    // The trailing (?:\d*\s*,\s*)? tolerates an optional (possibly blank) 8th field —
    // some TSPL dialects add an alignment parameter here, e.g. `...,10,,"content"`.
    const textMatch = stmt.match(/^TEXT\s+(\d+)\s*,\s*(\d+)\s*,\s*(?:"([^"]+)"|(\w+))\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*(?:\d*\s*,\s*)?"([\s\S]*)"/i);
    if (textMatch) {
      stats.textCount++;
      const x = parseInt(textMatch[1], 10);
      const y = parseInt(textMatch[2], 10);
      const font = textMatch[3] || textMatch[4];
      const rotation = parseInt(textMatch[5], 10);
      const xMul = parseInt(textMatch[6], 10);
      const yMul = parseInt(textMatch[7], 10);
      const text = textMatch[8];
      let size = 'normal';
      if (font === '4' || font === '5' || font.toUpperCase().includes('.TTF') || xMul > 1 || yMul > 1) size = 'double';
      else if (font === '3') size = 'double-height';
      commands.push({
        type: 'text',
        text,
        align: 'left',
        bold: font >= '3' || font.toUpperCase().includes('.TTF'),
        font,
        size,
        xMul,
        yMul,
        rotation,
        x,
        y,
        lineFeed: true,
        _tsplX: x,
        _tsplY: y,
        _tsplFont: font
      });
      continue;
    }

    const qrMatch = stmt.match(/^QRCODE\s+(\d+)\s*,\s*(\d+)\s*,\s*([LMQH])\s*,\s*(\d+)\s*,\s*([AM])\s*,\s*(\d+)(?:,\s*[^,"]+)*\s*,\s*"([\s\S]*)"/i);
    if (qrMatch) {
      stats.qrCount++;
      commands.push({
        type: 'qr',
        content: qrMatch[7],
        size: parseInt(qrMatch[4], 10),
        ecc: qrMatch[3].toUpperCase(),
        mode: qrMatch[5].toUpperCase(),
        rotation: parseInt(qrMatch[6], 10),
        align: 'left',
        x: parseInt(qrMatch[1], 10),
        y: parseInt(qrMatch[2], 10),
        _tsplX: parseInt(qrMatch[1], 10),
        _tsplY: parseInt(qrMatch[2], 10)
      } as PrintCommand);
      continue;
    }

    const bcMatch = stmt.match(/^BARCODE\s+(\d+)\s*,\s*(\d+)\s*,\s*"([^"]+)"\s*,\s*(\d+)(?:\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+))?\s*,\s*"([\s\S]*)"/i);
    if (bcMatch) {
      stats.barcodeCount++;
      commands.push({
        type: 'barcode',
        content: bcMatch[9] || bcMatch[5],
        barcodeType: bcMatch[3] || 'CODE128',
        height: parseInt(bcMatch[4], 10),
        width: 2,
        hri: true,
        align: 'left',
        x: parseInt(bcMatch[1], 10),
        y: parseInt(bcMatch[2], 10),
        _tsplX: parseInt(bcMatch[1], 10),
        _tsplY: parseInt(bcMatch[2], 10)
      });
      continue;
    }
  }

  return { widthMm, heightMm, gapMm, direction, commands, stats, rawTSPL: cleanTSPL };
}

export function parse(xmlString: string, options: ParseOptions = {}): ParsedAst {
  const { parseMode = 'smart' } = options;
  const trimmedInput = (xmlString || '').trim();

  const isTsplScript =
    trimmedInput.toLowerCase().includes('<xpml') ||
    trimmedInput.toUpperCase().includes('SIZE ') ||
    trimmedInput.toUpperCase().includes('QRCODE ') ||
    trimmedInput.toUpperCase().includes('CLS') ||
    (trimmedInput.toUpperCase().includes('TEXT ') && trimmedInput.includes('"'));

  if (isTsplScript) {
    const xpmlResult = parseXPMLScript(trimmedInput);
    return {
      rootTag: 'xpml',
      mediaType: 'gap',
      isXPML: true,
      rawTSPL: xpmlResult.rawTSPL,
      widthMm: xpmlResult.widthMm,
      heightMm: xpmlResult.heightMm,
      gapMm: xpmlResult.gapMm,
      direction: xpmlResult.direction,
      genericLines: xpmlResult.rawTSPL.split(/\r?\n/).filter((l) => l.trim().length > 0),
      commands: xpmlResult.commands,
      stats: xpmlResult.stats,
      title: 'XPML Label'
    };
  }

  const doc = parseXMLStringToDOM(xmlString);
  const rootEl = doc.documentElement;

  const rootTag = rootEl.tagName.toLowerCase();

  if (rootTag === 'xpml') {
    const xpmlResult = parseXPMLScript(trimmedInput);
    return {
      rootTag: 'xpml',
      mediaType: 'gap',
      isXPML: true,
      rawTSPL: xpmlResult.rawTSPL,
      widthMm: xpmlResult.widthMm,
      heightMm: xpmlResult.heightMm,
      gapMm: xpmlResult.gapMm,
      direction: xpmlResult.direction,
      genericLines: xpmlResult.rawTSPL.split(/\r?\n/).filter((l) => l.trim().length > 0),
      commands: xpmlResult.commands,
      stats: xpmlResult.stats,
      title: 'XPML Label'
    };
  }

  const mediaType = rootEl.getAttribute('media') || (rootTag === 'label' ? 'gap' : 'continuous');

  const genericLines = extractGenericTextNodes(rootEl, []);

  let commands: PrintCommand[] = [];
  if (parseMode === 'generic') {
    commands = genericLines.map((line) => {
      if (line.startsWith('---')) {
        return { type: 'divider', char: '-', length: 32, align: 'center' } as PrintCommand;
      }
      return { type: 'text', text: line, align: 'left', bold: false, size: 'normal', lineFeed: true } as PrintCommand;
    });
  } else {
    commands = parseElementToCommands(rootEl, { align: 'left' }, []);
    if (commands.length === 0 && genericLines.length > 0) {
      commands = genericLines.map((line) => ({ type: 'text', text: line, align: 'left', bold: false, size: 'normal', lineFeed: true }));
    }
  }

  let widthMm: number | null = null;
  let heightMm: number | null = null;

  const widthAttr = rootEl.getAttribute('width') || '';
  const heightAttr = rootEl.getAttribute('height') || '';
  const sizeAttr = rootEl.getAttribute('size') || '';

  if (widthAttr) widthMm = parseFloat(widthAttr);
  if (heightAttr) heightMm = parseFloat(heightAttr);

  if (sizeAttr && (!widthMm || !heightMm)) {
    const parts = sizeAttr.toLowerCase().split(/[x*,\s]+/);
    if (parts.length >= 2) {
      widthMm = parseFloat(parts[0]);
      heightMm = parseFloat(parts[1]);
    }
  }

  return {
    rootTag,
    mediaType,
    isXPML: false,
    widthMm,
    heightMm,
    genericLines,
    commands,
    title: rootEl.getAttribute('title') || 'Print Job'
  };
}
