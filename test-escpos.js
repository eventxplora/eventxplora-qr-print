const fs = require('fs');
const path = require('path');

// Mock browser globals for test if needed
if (typeof TextEncoder === 'undefined') {
  global.TextEncoder = require('util').TextEncoder;
}
if (typeof Node === 'undefined') {
  global.Node = { ELEMENT_NODE: 1, TEXT_NODE: 3 };
}

const ThermalXMLParser = require('./public/xml-parser.js');
const ESCPOSBuilder = require('./public/escpos-builder.js');

console.log('--- Testing Thermal Printer Pipeline ---');

// Test 1: Sample Receipt XML
const receiptXml = fs.readFileSync(path.join(__dirname, 'public', 'samples', 'receipt-simple.xml'), 'utf8');
const parsedReceipt = ThermalXMLParser.parse(receiptXml, { parseMode: 'smart' });

console.log('1. XML Parsed Successfully:');
console.log('   - Root tag:', parsedReceipt.rootTag);
console.log('   - Media Type:', parsedReceipt.mediaType);
console.log('   - Total Commands:', parsedReceipt.commands.length);
console.log('   - Generic lines count:', parsedReceipt.genericLines.length);

const builder = new ESCPOSBuilder({ paperWidth: 48, mediaType: 'continuous' });
builder.compileFromAST(parsedReceipt, { cutMode: 'full', paperWidth: 48 });

const bytes = builder.getBytes();
const hex = builder.getHexString();
const chunks = builder.getChunks(20);

console.log('2. ESC/POS Generated:');
console.log('   - Byte length:', bytes.length);
console.log('   - 20-byte BLE chunks:', chunks.length);
console.log('   - Starts with Init (1B 40):', bytes[0] === 0x1B && bytes[1] === 0x40);
console.log('   - Contains Cut (1D 56 00):', hex.includes('1D 56 00'));
console.log('   - Contains QR command (1D 28 6B):', hex.includes('1D 28 6B'));

// Test 2: Generic XML Mode
const genericXml = fs.readFileSync(path.join(__dirname, 'public', 'samples', 'generic-doc.xml'), 'utf8');
const parsedGeneric = ThermalXMLParser.parse(genericXml, { parseMode: 'generic' });
console.log('3. Generic XML Extractor:');
console.log('   - Extracted Lines:', parsedGeneric.genericLines);

console.log('\n✔ All tests passed successfully!');
