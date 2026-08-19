/**
 * XML Parser for Thermal Printing
 * Supports both:
 * 1. Generic recursive text extraction (document order, 1 line per text node)
 * 2. Structured thermal markup for rich receipts & labels (<qr>, <barcode>, <bold>, <align>, <table>, <cut/>, <feed/>)
 */

(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.ThermalXMLParser = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {

  const ELEMENT_NODE = 1;
  const TEXT_NODE = 3;

  /**
   * Generic Recursive Text Extractor
   * Traverses DOM tree in document order and collects all non-empty text node contents.
   * @param {Node} node 
   * @param {Array<string>} lines 
   */
  function extractGenericTextNodes(node, lines = []) {
    if (!node) return lines;

    if (node.nodeType === TEXT_NODE) {
      const trimmed = (node.nodeValue || '').trim();
      if (trimmed.length > 0) {
        lines.push(trimmed);
      }
    } else if (node.nodeType === ELEMENT_NODE) {
      // If node is a known self-closing separator like <cut/> or <divider/> or <br/>
      const tagName = (node.tagName || '').toLowerCase();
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

  /**
   * Parse XML string into DOM document
   * @param {string} xmlString 
   * @returns {Document}
   */
  function parseXMLStringToDOM(xmlString) {
    let ParserClass = typeof DOMParser !== 'undefined' ? DOMParser : null;
    if (!ParserClass && typeof require === 'function') {
      try {
        ParserClass = require('@xmldom/xmldom').DOMParser;
      } catch (e) {}
    }

    if (ParserClass) {
      const parser = new ParserClass();
      const doc = parser.parseFromString(xmlString, 'text/xml');
      const parserError = doc.querySelector ? doc.querySelector('parsererror') : null;
      if (parserError) {
        throw new Error('XML Parse Error: ' + parserError.textContent.trim());
      }
      return doc;
    }

    throw new Error('No DOMParser available in current runtime environment.');
  }

  function getChildren(element) {
    if (!element) return [];
    if (element.children && element.children.length !== undefined) {
      return Array.from(element.children);
    }
    const result = [];
    const nodes = element.childNodes || [];
    for (let i = 0; i < nodes.length; i++) {
      if (nodes[i].nodeType === ELEMENT_NODE) {
        result.push(nodes[i]);
      }
    }
    return result;
  }

  function findChildByTag(element, tagNames) {
    const list = getChildren(element);
    const tags = Array.isArray(tagNames) ? tagNames.map(t => t.toLowerCase()) : [tagNames.toLowerCase()];
    return list.find(child => tags.includes((child.tagName || '').toLowerCase()));
  }

  /**
   * Structured Parser
   * Converts XML elements into an array of print commands/items.
   * @param {Element} element 
   * @param {Object} context 
   * @param {Array<Object>} commands 
   */
  function parseElementToCommands(element, context = {}, commands = []) {
    if (!element || element.nodeType !== ELEMENT_NODE) return commands;

    const tag = (element.tagName || '').toLowerCase();
    const currentAlign = element.getAttribute ? (element.getAttribute('align') || context.align || 'left') : (context.align || 'left');
    const isBold = (element.getAttribute && element.getAttribute('bold') === 'true') || tag === 'b' || tag === 'strong' || context.bold || false;
    const isUnderline = (element.getAttribute && element.getAttribute('underline') === 'true') || tag === 'u' || context.underline || false;
    const fontSize = (element.getAttribute && element.getAttribute('size')) || context.size || 'normal'; // normal, double-height, double-width, double

    const children = getChildren(element);
    const textContent = (element.textContent || element.text || '').trim();

    switch (tag) {
      case 'receipt':
      case 'label':
      case 'document':
      case 'root':
      case 'body':
        // Container element: inherit and parse children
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
          commands.push({
            type: 'text',
            text: textContent,
            align: 'center',
            bold: isBold,
            underline: isUnderline,
            size: fontSize,
            lineFeed: true
          });
        }
        break;

      case 'right':
        for (let i = 0; i < children.length; i++) {
          parseElementToCommands(children[i], { ...context, align: 'right' }, commands);
        }
        if (children.length === 0 && textContent) {
          commands.push({
            type: 'text',
            text: textContent,
            align: 'right',
            bold: isBold,
            underline: isUnderline,
            size: fontSize,
            lineFeed: true
          });
        }
        break;

      case 'divider':
      case 'hr':
      case 'separator':
        const char = (element.getAttribute && element.getAttribute('char')) || '-';
        const length = parseInt(element.getAttribute && element.getAttribute('length'), 10) || 32;
        commands.push({
          type: 'divider',
          char: char,
          length: length,
          align: 'center'
        });
        break;

      case 'feed':
      case 'br':
        const lines = parseInt((element.getAttribute && (element.getAttribute('lines') || element.getAttribute('count'))) || '1', 10);
        commands.push({
          type: 'feed',
          lines: Math.max(1, lines)
        });
        break;

      case 'cut':
        const cutType = (element.getAttribute && element.getAttribute('type')) || 'full';
        commands.push({
          type: 'cut',
          cutType: cutType
        });
        break;

      case 'qr':
      case 'qrcode':
        const qrContent = textContent;
        const qrSize = parseInt((element.getAttribute && element.getAttribute('size')) || '6', 10);
        const qrEcc = (element.getAttribute && (element.getAttribute('ecc') || element.getAttribute('level'))) || 'M';
        const qrAlign = (element.getAttribute && element.getAttribute('align')) || 'center';
        if (qrContent) {
          commands.push({
            type: 'qr',
            content: qrContent,
            size: qrSize,
            ecc: qrEcc,
            align: qrAlign
          });
        }
        break;

      case 'barcode':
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
            barcodeType: barcodeType,
            height: barcodeHeight,
            width: barcodeWidth,
            hri: barcodeHri,
            align: barcodeAlign
          });
        }
        break;

      case 'table':
      case 'items':
        for (let i = 0; i < children.length; i++) {
          parseElementToCommands(children[i], context, commands);
        }
        break;

      case 'row':
      case 'item':
        let leftText = (element.getAttribute && (element.getAttribute('name') || element.getAttribute('label') || element.getAttribute('desc') || element.getAttribute('left'))) || '';
        let rightText = (element.getAttribute && (element.getAttribute('price') || element.getAttribute('value') || element.getAttribute('amount') || element.getAttribute('right'))) || '';

        const nameEl = findChildByTag(element, ['name', 'label', 'desc', 'left']);
        const priceEl = findChildByTag(element, ['price', 'value', 'amount', 'right']);

        if (nameEl) leftText = (nameEl.textContent || '').trim();
        if (priceEl && priceEl !== nameEl) rightText = (priceEl.textContent || '').trim();

        if (!leftText && !rightText && textContent) {
          leftText = textContent;
        }

        commands.push({
          type: 'row',
          left: leftText,
          right: rightText,
          bold: isBold
        });
        break;

      default:
        // Generic fallback for any unrecognized tag
        if (children.length > 0) {
          for (let i = 0; i < children.length; i++) {
            parseElementToCommands(children[i], context, commands);
          }
        } else if (textContent) {
          commands.push({
            type: 'text',
            text: textContent,
            align: currentAlign,
            bold: isBold,
            underline: isUnderline,
            size: fontSize,
            lineFeed: true
          });
        }
        break;
    }

    return commands;
  }

  /**
   * Parse raw TSPL script into structured preview commands and metadata.
   * Handles multiline strings inside quotes (such as vCards in QRCODE).
   * Extracts SIZE, GAP, DIRECTION, TEXT, QRCODE, BARCODE, BAR, BOX, REVERSE, etc.
   * Robustly strips Windows spooler XML delimiters (<xpml>, <page...>, </page>, <end/>).
   * @param {string} tsplScript - Raw TSPL or Spooler text content
   * @returns {Object} { widthMm, heightMm, gapMm, direction, commands, stats, rawTSPL }
   */
  function parseXPMLScript(tsplScript) {
    let widthMm = 76;
    let heightMm = 50;
    let gapMm = 2;
    let direction = 1;
    const commands = [];
    const stats = { textCount: 0, qrCount: 0, barcodeCount: 0, barCount: 0, reverseCount: 0, boxCount: 0 };

    // Strip spooler wrappers like <xpml>, <page quantity='0' pitch='50.0 mm'>, </page>, <end/>
    const cleanTSPL = (tsplScript || '').replace(/<\/?(?:xpml|page|end)[^>]*>/gi, '').trim();

    // Tokenize into TSPL statements while respecting quoted strings that span multiple lines
    const statements = [];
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
      const upper = stmt.toUpperCase();

      // SIZE 76 mm, 50 mm OR SIZE 76mm,50mm OR SIZE 3, 2 (inches)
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

      // GAP 2 mm, 0 mm OR GAP 2mm
      const gapMatch = stmt.match(/^GAP\s+([\d.]+)\s*mm/i);
      if (gapMatch) {
        gapMm = parseFloat(gapMatch[1]);
        continue;
      }

      // DIRECTION 1 or DIRECTION 0 or DIRECTION 0,0
      const dirMatch = stmt.match(/^DIRECTION\s+([01])/i);
      if (dirMatch) {
        direction = parseInt(dirMatch[1], 10);
        continue;
      }

      // REVERSE x,y,w,h
      const revMatch = stmt.match(/^REVERSE\s+([\d]+)\s*,\s*([\d]+)\s*,\s*([\d]+)\s*,\s*([\d]+)/i);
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

      // BOX x1,y1,x2,y2,thickness
      const boxMatch = stmt.match(/^BOX\s+([\d]+)\s*,\s*([\d]+)\s*,\s*([\d]+)\s*,\s*([\d]+)\s*,\s*([\d]+)/i);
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
          thickness: thickness,
          _tsplX: x1,
          _tsplY: y1
        });
        continue;
      }

      // BAR x,y,width,height (both vertical rules and horizontal bars)
      const barMatch = stmt.match(/^BAR\s+([\d]+)\s*,\s*([\d]+)\s*,\s*([\d]+)\s*,\s*([\d]+)/i);
      if (barMatch) {
        stats.barCount++;
        const barX = parseInt(barMatch[1], 10);
        const barY = parseInt(barMatch[2], 10);
        const barW = parseInt(barMatch[3], 10);
        const barH = parseInt(barMatch[4], 10);
        commands.push({
          type: 'bar',
          x: barX,
          y: barY,
          width: barW,
          height: barH,
          _tsplX: barX,
          _tsplY: barY
        });
        continue;
      }

      // TEXT x,y,"font",rotation,xmul,ymul,"content"
      const textMatch = stmt.match(/^TEXT\s+([\d]+)\s*,\s*([\d]+)\s*,\s*(?:"([^"]+)"|(\w+))\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*"([\s\S]*)"/i);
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
          text: text,
          align: 'left',
          bold: font >= '3' || font.toUpperCase().includes('.TTF'),
          font: font,
          size: size,
          xMul: xMul,
          yMul: yMul,
          rotation: rotation,
          x: x,
          y: y,
          lineFeed: true,
          _tsplX: x,
          _tsplY: y,
          _tsplFont: font
        });
        continue;
      }

      // QRCODE x,y,ecc,cellwidth,mode,rotation,[model,mask,]"data"
      const qrMatch = stmt.match(/^QRCODE\s+([\d]+)\s*,\s*([\d]+)\s*,\s*([LMQH])\s*,\s*(\d+)\s*,\s*([AM])\s*,\s*(\d+)(?:,\s*[^,"]+)*\s*,\s*"([\s\S]*)"/i);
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
        });
        continue;
      }

      // BARCODE x,y,"type",height,readable,rotation,narrow,wide,"content"
      const bcMatch = stmt.match(/^BARCODE\s+([\d]+)\s*,\s*([\d]+)\s*,\s*"([^"]+)"\s*,\s*(\d+)(?:\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+))?\s*,\s*"([\s\S]*)"/i);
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

  /**
   * Main Parsing Entrypoint
   * @param {string} xmlString - Raw XML or XPML/TSPL code
   * @param {Object} options - { parseMode: 'smart' | 'generic', defaultAlign: 'left' }
   * @returns {Object} { mode, commands, rawLines, metadata }
   */
  function parse(xmlString, options = {}) {
    const { parseMode = 'smart' } = options;
    const trimmedInput = (xmlString || '').trim();

    // Check if input is XPML or TSPL script (including Windows spooler format with multiple <page> / <xpml> blocks)
    const isTsplScript = trimmedInput.toLowerCase().includes('<xpml') ||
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
        genericLines: xpmlResult.rawTSPL.split(/\r?\n/).filter(l => l.trim().length > 0),
        commands: xpmlResult.commands,
        stats: xpmlResult.stats,
        title: 'XPML Label'
      };
    }

    const doc = parseXMLStringToDOM(xmlString);
    const rootEl = doc.documentElement;

    const rootTag = rootEl.tagName.toLowerCase();

    // ─── XPML Mode: raw TSPL passthrough ───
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
        genericLines: xpmlResult.rawTSPL.split(/\r?\n/).filter(l => l.trim().length > 0),
        commands: xpmlResult.commands,
        stats: xpmlResult.stats,
        title: 'XPML Label'
      };
    }

    const mediaType = rootEl.getAttribute('media') || (rootTag === 'label' ? 'gap' : 'continuous');

    // 1. Generic extraction (1 line per text node)
    const genericLines = extractGenericTextNodes(rootEl, []);

    // 2. Structured extraction
    let commands = [];
    if (parseMode === 'generic') {
      commands = genericLines.map((line) => {
        if (line.startsWith('---')) {
          return { type: 'divider', char: '-', length: 32, align: 'center' };
        }
        return {
          type: 'text',
          text: line,
          align: 'left',
          bold: false,
          size: 'normal',
          lineFeed: true
        };
      });
    } else {
      commands = parseElementToCommands(rootEl, { align: 'left' }, []);
      // If no commands were generated, fallback to generic
      if (commands.length === 0 && genericLines.length > 0) {
        commands = genericLines.map((line) => ({
          type: 'text',
          text: line,
          align: 'left',
          bold: false,
          size: 'normal',
          lineFeed: true
        }));
      }
    }

    let widthMm = null;
    let heightMm = null;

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
      rootTag: rootTag,
      mediaType: mediaType,
      isXPML: false,
      widthMm: widthMm,
      heightMm: heightMm,
      genericLines: genericLines,
      commands: commands,
      title: rootEl.getAttribute('title') || 'Print Job'
    };
  }

  return {
    parse,
    parseXPMLScript,
    extractGenericTextNodes,
    parseXMLStringToDOM
  };
});
