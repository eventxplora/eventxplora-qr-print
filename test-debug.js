const p = require('./public/xml-parser.js');
const b = require('./public/escpos-builder.js');

if (typeof TextEncoder === 'undefined') {
  global.TextEncoder = require('util').TextEncoder;
}
if (typeof Node === 'undefined') {
  global.Node = { ELEMENT_NODE: 1, TEXT_NODE: 3 };
}

const input = `<xpml>
<page quantity='0' pitch='50.0 mm'>
</xpml>

SIZE 72 mm, 50 mm
GAP 3 mm, 0 mm
SET RIBBON OFF
DIRECTION 0,0
REFERENCE 0,0
OFFSET 0 mm
SET PEEL OFF
SET CUTTER OFF

<xpml>
</page>
</xpml>

<xpml>
<page quantity='1' pitch='50.0 mm'>
</xpml>

SET TEAR ON
CLS

QRCODE 107,140,L,4,A,0,M2,S7,"BEGIN:VCARD VERSION:3.0 FN:Bharat Choudhari ORG:Event Explora TEL;TYPE=CELL:+15551234567 EMAIL:bharat@example.com PRODID:EventExplora END:VCARD"

CODEPAGE 1252

TEXT 20,20,"ROMAN.TTF",0,1,14,"BHARAT CHOUDHARI"

TEXT 20,68,"0",0,9,9,"EVENT EXPLORA"

TEXT 20,102,"0",0,9,9,"BHARAT CHOUDHARI"

TEXT 20,349,"0",0,11,10,"Event Explora"

PRINT 1,1

<xpml>
</page>
</xpml>

<xpml>
<end/>
</xpml>`;

try {
  const parsed = p.parse(input);
  console.log('✔ ThermalXMLParser.parse SUCCESS:');
  console.log('Dimensions:', `${parsed.widthMm}mm x ${parsed.heightMm}mm, Gap: ${parsed.gapMm}mm, Dir: ${parsed.direction}`);
  console.log('Commands count:', parsed.commands.length);
  for (const c of parsed.commands) {
    console.log(` - [${c.type}] at (${c.x}, ${c.y}) font="${c.font}" text="${c.text || c.content}"`);
  }

  const builder = new b({ protocol: 'tspl' });
  builder.compileRawTSPL(parsed.rawTSPL);
  const bytes = builder.getBytes();
  console.log('Compiled TSPL Bytes:', bytes.length);
  console.log('Annotations count:', builder.getAnnotations().length);
} catch (e) {
  console.error('FAILED:', e);
}
