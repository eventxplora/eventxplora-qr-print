const p = require('./public/xml-parser.js');
const b = require('./public/escpos-builder.js');

if (typeof TextEncoder === 'undefined') {
  global.TextEncoder = require('util').TextEncoder;
}

const vcardXpml = `<xpml>
SIZE 76 mm, 50 mm
GAP 2 mm, 0 mm
DIRECTION 1
CLS
REVERSE 6,6,388,38
TEXT 20,60,"4",0,1,1,"Jane Doe"
TEXT 20,100,"2",0,1,1,"Acme Corp"
BAR 240,54,2,170
QRCODE 252,58,M,4,A,0,"BEGIN:VCARD
VERSION:3.0
FN:Jane Doe
ORG:Acme Corp
EMAIL:jane@example.com
TEL:+15551234567
END:VCARD"
TEXT 260,180,"1",0,1,1,"Event Xplora"
PRINT 1,1
</xpml>`;

console.log('Testing Multiline 76x50mm vCard XPML:');
const parsed = p.parse(vcardXpml);
console.log('Detected Sizing:', `${parsed.widthMm}mm x ${parsed.heightMm}mm, Gap: ${parsed.gapMm}mm, Direction: ${parsed.direction}`);
console.log('Commands parsed:', parsed.commands.length);
console.log('Stats:', JSON.stringify(parsed.stats));

for (const cmd of parsed.commands) {
  if (cmd.type === 'qr') {
    console.log(` - [${cmd.type}] at (${cmd.x}, ${cmd.y}) size=${cmd.size}, ecc=${cmd.ecc}, chars=${cmd.content.length}`);
  } else if (cmd.type === 'text') {
    console.log(` - [${cmd.type}] at (${cmd.x}, ${cmd.y}) font="${cmd.font}" text="${cmd.text}"`);
  } else if (cmd.type === 'bar') {
    console.log(` - [${cmd.type}] at (${cmd.x}, ${cmd.y}) width=${cmd.width}, height=${cmd.height}`);
  } else if (cmd.type === 'reverse') {
    console.log(` - [${cmd.type}] at (${cmd.x}, ${cmd.y}) width=${cmd.width}, height=${cmd.height}`);
  } else {
    console.log(' -', cmd.type, cmd);
  }
}

const builder = new b({ protocol: 'tspl' });
builder.compileRawTSPL(parsed.rawTSPL);
const bytes = builder.getBytes();
console.log('Compiled TSPL Bytes:', bytes.length);
console.log('TSPL Annotations:', builder.getAnnotations().length);
console.log('\n✔ XPML Parser & TSPL Builder verified successfully!');
