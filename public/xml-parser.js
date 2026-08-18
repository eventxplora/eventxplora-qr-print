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
   * Main Parsing Entrypoint
   * @param {string} xmlString - Raw XML code
   * @param {Object} options - { parseMode: 'smart' | 'generic', defaultAlign: 'left' }
   * @returns {Object} { mode, commands, rawLines, metadata }
   */
  function parse(xmlString, options = {}) {
    const { parseMode = 'smart' } = options;
    const doc = parseXMLStringToDOM(xmlString);
    const rootEl = doc.documentElement;

    const rootTag = rootEl.tagName.toLowerCase();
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
      widthMm: widthMm,
      heightMm: heightMm,
      genericLines: genericLines,
      commands: commands,
      title: rootEl.getAttribute('title') || 'Print Job'
    };
  }

  return {
    parse,
    extractGenericTextNodes,
    parseXMLStringToDOM
  };
});
