/**
 * Application Controller for Scanlife / Xprinter XP-Q600 Thermal Print Studio
 * Comprehensive support for Web Bluetooth (BLE), Direct Web Serial, Direct WebUSB, and Serial Bridge.
 */

/// Global State
const state = {
  currentPath: 'A', // 'A' (Web BLE) | 'B' (Direct Web Serial) | 'C' (Direct WebUSB) | 'D' (Serial Bridge)
  activeStudioTab: 'xml', // 'xml' | 'xpml'

  // Web Bluetooth (Path A)
  bleDevice: null,
  bleServer: null,
  bleService: null,
  bleCharacteristic: null,
  discoveredServices: [],
  discoveredCharacteristics: [],

  // Direct Web Serial (Path B)
  webSerialPort: null,
  webSerialWriter: null,

  // Direct WebUSB (Path C)
  webUsbDevice: null,
  webUsbEndpoint: null,

  // Serial Bridge (Path D)
  bridgeAvailable: false,
  availablePorts: [],
  selectedPort: '',
  selectedBaudRate: 9600,

  // Print Configuration
  protocol: 'escpos', // 'escpos' | 'tspl'
  qrMode: 'raster', // 'raster' (GS v 0 - universal) | 'native' (GS ( k)
  mediaType: 'gap', // 'continuous' | 'gap' | 'blackmark'
  paperWidth: 48, // 48 cols (80mm) or 32 cols (58mm)
  labelWidthMm: 50,
  labelHeightMm: 50,
  cutMode: 'none', // 'full' | 'partial' | 'none'
  chunkSize: 20,
  chunkDelay: 20,
  genericMode: false,

  // Compiled Data
  currentXml: '',
  currentXpml: '',
  parsedAst: null,
  compiledBytes: new Uint8Array(0),
  compiledAnnotations: [],

  isPrinting: false
};

const DEFAULT_XPML_SCRIPT = `<xpml>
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

// Known BLE Services common across all thermal printers (Xprinter, POS-58/80, Goojprt, Phomemo, Munbyn, MPT-II, etc.)
const KNOWN_BLE_SERVICES = [
  { uuid: '0000ff00-0000-1000-8000-00805f9b34fb', name: 'Xprinter / Standard POS 0xFF00' },
  { uuid: '0000fee7-0000-1000-8000-00805f9b34fb', name: 'Tencent / POS BLE 0xFEE7' },
  { uuid: '0000fff0-0000-1000-8000-00805f9b34fb', name: 'Standard POS 0xFFF0' },
  { uuid: '0000ffe0-0000-1000-8000-00805f9b34fb', name: 'HM-10 Serial 0xFFE0' },
  { uuid: '6e400001-b5a3-f393-e0a9-e50e24dcca9e', name: 'Nordic UART Service' },
  { uuid: '49535343-fe7d-4ae5-8fa9-9fafd205e455', name: 'ISSC Transparent UART' },
  { uuid: '000018f0-0000-1000-8000-00805f9b34fb', name: 'Generic Printer 0x18F0' },
  { uuid: 'e7810a71-73ae-499d-8c15-faa9aef0c3f2', name: '4BARCODE / OFFNOVA TSPL (Nordic UART)' },
  { uuid: '0000fee0-0000-1000-8000-00805f9b34fb', name: 'POS BLE 0xFEE0' },
  { uuid: '0000ae30-0000-1000-8000-00805f9b34fb', name: 'POS BLE 0xAE30' },
  { uuid: '0000ae00-0000-1000-8000-00805f9b34fb', name: 'POS BLE 0xAE00' },
  { uuid: '0000ff80-0000-1000-8000-00805f9b34fb', name: 'POS BLE 0xFF80' },
  { uuid: '0000ffff-0000-1000-8000-00805f9b34fb', name: 'POS BLE 0xFFFF' },
  { uuid: '000018f1-0000-1000-8000-00805f9b34fb', name: 'POS BLE 0x18F1' },
  { uuid: 'd973f2e0-b19e-11e2-9e96-0800200c9a66', name: 'Custom UART 0xD973' }
];

// Standard GATT service UUIDs to exclude from primary printer selection
const EXCLUDED_GATT_SERVICES = [
  '00001800-0000-1000-8000-00805f9b34fb', // Generic Access
  '00001801-0000-1000-8000-00805f9b34fb', // Generic Attribute
  '0000180a-0000-1000-8000-00805f9b34fb'  // Device Information
];

// Document Ready Initialization
document.addEventListener('DOMContentLoaded', async () => {
  log('Thermal Print Studio Initialized', 'info');

  if (navigator.bluetooth) {
    log('Web Bluetooth API is available (Ready for BLE).', 'success');
  } else {
    log('Web Bluetooth is not supported in this browser.', 'warn');
  }

  if (navigator.serial) {
    log('Web Serial API is available (Ready for direct USB/COM).', 'success');
  }

  if (navigator.usb) {
    log('WebUSB API is available (Ready for direct USB).', 'success');
  }

  // Check Serial Bridge status in background
  await checkBridgeStatus();
  if (state.bridgeAvailable) {
    await fetchSerialPorts();
  }

  // Initialize XPML editor with default self-sizing vCard template
  const xpmlTextarea = document.getElementById('xpmlEditor');
  if (xpmlTextarea) {
    xpmlTextarea.value = DEFAULT_XPML_SCRIPT;
  }

  setupDragAndDrop();
  loadSample('label50x50');
});

/**
 * Studio Mode Switcher ('xml' | 'xpml')
 */
function switchStudioTab(tab) {
  state.activeStudioTab = tab;

  const btnXml = document.getElementById('studioTabXml');
  const btnXpml = document.getElementById('studioTabXpml');
  const viewXml = document.getElementById('xmlStudioView');
  const viewXpml = document.getElementById('xpmlStudioView');

  if (tab === 'xml') {
    btnXml.classList.add('active');
    btnXpml.classList.remove('active');
    viewXml.style.display = 'block';
    viewXpml.style.display = 'none';
    log('Switched to XML Template Studio (ESC/POS mode)', 'info');
    onEditorChanged();
  } else {
    btnXpml.classList.add('active');
    btnXml.classList.remove('active');
    viewXpml.style.display = 'block';
    viewXml.style.display = 'none';
    log('Switched to XPML Label Studio (Self-Sized TSPL mode)', 'info');
    onXpmlEditorChanged();
  }
}

/**
 * Switch Path Tab ('A' | 'B' | 'C' | 'D')
 */
function switchPath(path) {
  state.currentPath = path;

  const tabA = document.getElementById('tabPathA');
  const tabB = document.getElementById('tabPathB');
  const tabC = document.getElementById('tabPathC');
  const tabD = document.getElementById('tabPathD');

  const ctrlA = document.getElementById('pathAControls');
  const ctrlB = document.getElementById('pathBControls');
  const ctrlC = document.getElementById('pathCControls');
  const ctrlD = document.getElementById('pathDControls');

  [tabA, tabB, tabC, tabD].forEach(t => t && t.classList.remove('active'));
  [ctrlA, ctrlB, ctrlC, ctrlD].forEach(c => c && (c.style.display = 'none'));

  if (path === 'A') {
    tabA.classList.add('active');
    ctrlA.style.display = 'block';
    log('Switched to Path A: Direct Web Bluetooth (BLE)', 'info');
  } else if (path === 'B') {
    tabB.classList.add('active');
    ctrlB.style.display = 'block';
    log('Switched to Path B: Direct Web Serial (USB / COM)', 'info');
  } else if (path === 'C') {
    tabC.classList.add('active');
    ctrlC.style.display = 'block';
    log('Switched to Path C: Direct WebUSB', 'info');
  } else if (path === 'D') {
    tabD.classList.add('active');
    ctrlD.style.display = 'block';
    log('Switched to Path D: Local Serial Bridge (Node.js)', 'info');
    if (state.availablePorts.length === 0) {
      fetchSerialPorts();
    }
  }
}

/**
 * Switch Preview / Hex Inspector Tab
 */
function switchPreviewTab(tab) {
  const tabPrev = document.getElementById('tabPreview');
  const tabHex = document.getElementById('tabHex');
  const viewPrev = document.getElementById('previewTabContent');
  const viewHex = document.getElementById('hexTabContent');

  if (tab === 'preview') {
    tabPrev.classList.add('active');
    tabHex.classList.remove('active');
    viewPrev.style.display = 'flex';
    viewHex.style.display = 'none';
  } else {
    tabHex.classList.add('active');
    tabPrev.classList.remove('active');
    viewHex.style.display = 'flex';
    viewPrev.style.display = 'none';
  }
}

/**
 * Drag & Drop Setup for both XML and XPML dropzones
 */
function setupDragAndDrop() {
  setupSingleDropzone('dropzone', readUploadedFile);
  setupSingleDropzone('xpmlDropzone', readUploadedXpmlFile);
}

function setupSingleDropzone(id, fileCallback) {
  const dropzone = document.getElementById(id);
  if (!dropzone) return;

  ['dragenter', 'dragover'].forEach(eventName => {
    dropzone.addEventListener(eventName, (e) => {
      e.preventDefault();
      e.stopPropagation();
      dropzone.classList.add('dragover');
    }, false);
  });

  ['dragleave', 'drop'].forEach(eventName => {
    dropzone.addEventListener(eventName, (e) => {
      e.preventDefault();
      e.stopPropagation();
      dropzone.classList.remove('dragover');
    }, false);
  });

  dropzone.addEventListener('drop', (e) => {
    const dt = e.dataTransfer;
    const files = dt.files;
    if (files.length > 0) {
      fileCallback(files[0]);
    }
  }, false);
}

function handleFileUpload(event) {
  const files = event.target.files;
  if (files && files.length > 0) {
    readUploadedFile(files[0]);
  }
}

function readUploadedFile(file) {
  const reader = new FileReader();
  reader.onload = (e) => {
    const content = e.target.result;
    document.getElementById('xmlEditor').value = content;
    log(`Loaded file: ${file.name} (${content.length} chars)`, 'success');
    onEditorChanged();
  };
  reader.onerror = () => {
    log(`Failed to read file: ${file.name}`, 'error');
  };
  reader.readAsText(file);
}

function handleXpmlFileUpload(event) {
  const files = event.target.files;
  if (files && files.length > 0) {
    readUploadedXpmlFile(files[0]);
  }
}

function readUploadedXpmlFile(file) {
  const reader = new FileReader();
  reader.onload = (e) => {
    const content = e.target.result;
    document.getElementById('xpmlEditor').value = content;
    log(`Loaded XPML file: ${file.name} (${content.length} chars)`, 'success');
    onXpmlEditorChanged();
  };
  reader.onerror = () => {
    log(`Failed to read XPML file: ${file.name}`, 'error');
  };
  reader.readAsText(file);
}

/**
 * Load Sample XML templates
 */
async function loadSample(sampleName) {
  const sampleMap = {
    label50x50: 'samples/label-50x50.xml',
    receipt: 'samples/receipt-simple.xml',
    shipping: 'samples/label-shipping.xml',
    product: 'samples/label-product.xml',
    generic: 'samples/generic-doc.xml'
  };

  const path = sampleMap[sampleName];
  if (!path) return;

  try {
    const res = await fetch(path);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const xml = await res.text();
    document.getElementById('xmlEditor').value = xml;
    log(`Loaded XML template: ${sampleName}`, 'info');
    onEditorChanged();
  } catch (err) {
    log(`Error loading sample ${sampleName}: ${err.message}`, 'error');
  }
}

/**
 * Load XPML Sample Templates
 */
async function loadXpmlSample(sampleName) {
  const sampleMap = {
    vcard76x50: 'samples/xpml-vcard-76x50.xml',
    eventPass: 'samples/xpml-event-pass.xml',
    shipping: 'samples/xpml-shipping.xml',
    badge50x30: 'samples/xpml-badge.xml'
  };

  const path = sampleMap[sampleName];
  if (!path) return;

  try {
    const res = await fetch(path);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const xpml = await res.text();
    document.getElementById('xpmlEditor').value = xpml;
    log(`Loaded XPML template: ${sampleName}`, 'info');
    onXpmlEditorChanged();
  } catch (err) {
    log(`Error loading XPML sample ${sampleName}: ${err.message}`, 'error');
  }
}

function onLabelPresetChanged() {
  const preset = document.getElementById('labelPresetSelect').value;
  const widthInput = document.getElementById('labelWidthInput');
  const heightInput = document.getElementById('labelHeightInput');
  const mediaSelect = document.getElementById('mediaTypeSelect');

  if (preset === '50x50') {
    state.labelWidthMm = 50;
    state.labelHeightMm = 50;
    widthInput.value = 50;
    heightInput.value = 50;
    mediaSelect.value = 'gap';
    state.mediaType = 'gap';
  } else if (preset === '50x30') {
    state.labelWidthMm = 50;
    state.labelHeightMm = 30;
    widthInput.value = 50;
    heightInput.value = 30;
    mediaSelect.value = 'gap';
    state.mediaType = 'gap';
  } else if (preset === '40x30') {
    state.labelWidthMm = 40;
    state.labelHeightMm = 30;
    widthInput.value = 40;
    heightInput.value = 30;
    mediaSelect.value = 'gap';
    state.mediaType = 'gap';
  } else if (preset === '76x50') {
    state.labelWidthMm = 76;
    state.labelHeightMm = 50;
    widthInput.value = 76;
    heightInput.value = 50;
    mediaSelect.value = 'gap';
    state.mediaType = 'gap';
  } else if (preset === '80x0') {
    state.labelWidthMm = 80;
    state.labelHeightMm = 0;
    widthInput.value = 80;
    heightInput.value = 0;
    mediaSelect.value = 'continuous';
    state.mediaType = 'continuous';
  } else if (preset === '58x0') {
    state.labelWidthMm = 58;
    state.labelHeightMm = 0;
    widthInput.value = 58;
    heightInput.value = 0;
    mediaSelect.value = 'continuous';
    state.mediaType = 'continuous';
  }

  onMediaSettingsChanged();
}

function onCustomDimensionsChanged() {
  state.labelWidthMm = parseFloat(document.getElementById('labelWidthInput').value) || 50;
  state.labelHeightMm = parseFloat(document.getElementById('labelHeightInput').value) || 50;
  document.getElementById('labelPresetSelect').value = 'custom';
  onMediaSettingsChanged();
}

/**
 * Live XML & Settings Change Handler
 */
function onEditorChanged() {
  const xml = document.getElementById('xmlEditor').value;
  state.currentXml = xml;
  state.genericMode = document.getElementById('chkGenericMode')?.checked || false;
  state.protocol = document.getElementById('printerProtocolSelect')?.value || 'escpos';
  state.qrMode = document.getElementById('qrModeSelect')?.value || 'raster';

  try {
    const parseMode = state.genericMode ? 'generic' : 'smart';
    const parsed = ThermalXMLParser.parse(xml, { parseMode: parseMode });
    state.parsedAst = parsed;

    if (parsed.mediaType && parsed.mediaType !== state.mediaType) {
      state.mediaType = parsed.mediaType;
      document.getElementById('mediaTypeSelect').value = parsed.mediaType;
    }

    if (parsed.widthMm) {
      state.labelWidthMm = parsed.widthMm;
      document.getElementById('labelWidthInput').value = parsed.widthMm;
    }
    if (parsed.heightMm) {
      state.labelHeightMm = parsed.heightMm;
      document.getElementById('labelHeightInput').value = parsed.heightMm;
    }

    // Build byte buffer
    const builder = new ESCPOSBuilder({
      paperWidth: parseInt(document.getElementById('paperWidthSelect').value, 10) || 48,
      mediaType: state.mediaType,
      protocol: state.protocol,
      qrMode: state.qrMode
    });

    builder.compileFromAST(parsed, {
      cutMode: document.getElementById('cutModeSelect').value,
      paperWidth: parseInt(document.getElementById('paperWidthSelect').value, 10) || 48,
      labelWidthMm: state.labelWidthMm,
      labelHeightMm: state.labelHeightMm,
      mediaType: state.mediaType,
      protocol: state.protocol,
      qrMode: state.qrMode
    });

    state.compiledBytes = builder.getBytes();
    state.compiledAnnotations = builder.getAnnotations();

    renderVisualPreview(parsed);
    renderHexInspector(state.compiledBytes, state.compiledAnnotations, builder.getChunks(state.chunkSize));

  } catch (err) {
    document.getElementById('previewContent').innerHTML = `
      <div style="color: #ef4444; font-family: sans-serif; font-size: 11px; padding: 10px; background: #fee2e2; border-radius: 4px;">
        <strong>XML Parsing Error:</strong><br/>${escapeHtml(err.message)}
      </div>
    `;
  }
}

/**
 * Live XPML / Self-Sizing TSPL Change Handler
 */
function onXpmlEditorChanged() {
  const xpmlText = document.getElementById('xpmlEditor').value;
  state.currentXpml = xpmlText;
  state.protocol = 'tspl';
  state.mediaType = 'gap';

  try {
    const parsed = ThermalXMLParser.parse(xpmlText);
    state.parsedAst = parsed;

    const widthMm = parsed.widthMm || 76;
    const heightMm = parsed.heightMm || 50;
    const gapMm = parsed.gapMm !== undefined ? parsed.gapMm : 2;
    const direction = parsed.direction !== undefined ? parsed.direction : 1;

    state.labelWidthMm = widthMm;
    state.labelHeightMm = heightMm;

    // Update Live XPML Spec Pill Bar
    const specSize = document.getElementById('xpmlSpecSize');
    const specDots = document.getElementById('xpmlSpecDots');
    const specGap = document.getElementById('xpmlSpecGap');
    const specDir = document.getElementById('xpmlSpecDir');
    const specObjects = document.getElementById('xpmlSpecObjects');

    if (specSize) specSize.textContent = `${widthMm.toFixed(1)} × ${heightMm.toFixed(1)} mm`;
    if (specDots) specDots.textContent = `(${Math.round(widthMm * 8)} × ${Math.round(heightMm * 8)} dots)`;
    if (specGap) specGap.textContent = `${gapMm.toFixed(1)} mm`;
    if (specDir) specDir.textContent = `${direction} (${direction === 0 ? 'Inverted' : 'Normal'})`;

    if (specObjects && parsed.stats) {
      const parts = [];
      if (parsed.stats.qrCount > 0) parts.push(`${parsed.stats.qrCount} QR`);
      if (parsed.stats.textCount > 0) parts.push(`${parsed.stats.textCount} Text`);
      if (parsed.stats.barCount > 0) parts.push(`${parsed.stats.barCount} Bar`);
      if (parsed.stats.reverseCount > 0) parts.push(`${parsed.stats.reverseCount} Reverse`);
      if (parsed.stats.boxCount > 0) parts.push(`${parsed.stats.boxCount} Box`);
      if (parsed.stats.barcodeCount > 0) parts.push(`${parsed.stats.barcodeCount} Barcode`);
      specObjects.textContent = parts.length > 0 ? parts.join(' • ') : `${parsed.commands.length} Commands`;
    }

    // Direct TSPL compile
    const builder = new ESCPOSBuilder({ protocol: 'tspl' });
    builder.compileRawTSPL(parsed.rawTSPL || xpmlText);

    state.compiledBytes = builder.getBytes();
    state.compiledAnnotations = builder.getAnnotations();

    renderVisualPreview(parsed);
    renderHexInspector(state.compiledBytes, state.compiledAnnotations, builder.getChunks(state.chunkSize));

  } catch (err) {
    document.getElementById('previewContent').innerHTML = `
      <div style="color: #ef4444; font-family: sans-serif; font-size: 11px; padding: 10px; background: #fee2e2; border-radius: 4px;">
        <strong>XPML Parsing Error:</strong><br/>${escapeHtml(err.message)}
      </div>
    `;
  }
}

function onMediaSettingsChanged() {
  state.mediaType = document.getElementById('mediaTypeSelect').value;
  state.paperWidth = parseInt(document.getElementById('paperWidthSelect').value, 10) || 48;
  state.cutMode = document.getElementById('cutModeSelect').value;

  const paperEl = document.getElementById('thermalPaper');
  
  if (state.mediaType === 'gap' || state.mediaType === 'blackmark') {
    paperEl.classList.add('label-mode');
    paperEl.classList.remove('width-58');
    
    const pixelWidth = Math.max(220, Math.min(360, (state.labelWidthMm || 50) * 5.6));
    paperEl.style.width = `${pixelWidth}px`;
    if (state.labelHeightMm > 0) {
      const pixelHeight = Math.max(200, Math.min(500, state.labelHeightMm * 5.6));
      paperEl.style.minHeight = `${pixelHeight}px`;
    } else {
      paperEl.style.minHeight = 'auto';
    }
  } else {
    paperEl.classList.remove('label-mode');
    paperEl.style.minHeight = 'auto';
    if (state.paperWidth === 32) {
      paperEl.classList.add('width-58');
      paperEl.style.width = '240px';
    } else {
      paperEl.classList.remove('width-58');
      paperEl.style.width = '320px';
    }
  }

  if (state.activeStudioTab === 'xpml') {
    onXpmlEditorChanged();
  } else {
    onEditorChanged();
  }
}

/**
 * Render Visual Thermal Paper & 2D TSPL Label Preview
 */
function renderVisualPreview(parsed) {
  const container = document.getElementById('previewContent');
  container.innerHTML = '';

  const isXpml = parsed.isXPML || state.activeStudioTab === 'xpml';

  // ─── 2D TSPL DIE-CUT LABEL PREVIEW ───
  if (isXpml) {
    const widthMm = parsed.widthMm || 76;
    const heightMm = parsed.heightMm || 50;
    const dotsW = Math.round(widthMm * 8);
    const dotsH = Math.round(heightMm * 8);

    // Fit within preview panel (max ~320px width)
    const maxPreviewWidth = 320;
    const scale = Math.min(maxPreviewWidth / dotsW, 0.7);
    const canvasW = Math.round(dotsW * scale);
    const canvasH = Math.round(dotsH * scale);

    const wrapper = document.createElement('div');
    wrapper.className = 'tspl-label-wrapper';

    const rulerHeader = document.createElement('div');
    rulerHeader.className = 'label-ruler-header';
    rulerHeader.innerHTML = `
      <span>🏷️ <strong>${widthMm.toFixed(1)} × ${heightMm.toFixed(1)} mm</strong> (${dotsW} × ${dotsH} dots)</span>
      <span>TSPL • Gap: ${parsed.gapMm || 2}mm</span>
    `;
    wrapper.appendChild(rulerHeader);

    const canvas = document.createElement('div');
    canvas.className = 'tspl-label-canvas';
    canvas.style.width = `${canvasW}px`;
    canvas.style.height = `${canvasH}px`;

    const commands = parsed.commands || [];
    const reverseBoxes = commands.filter(c => c.type === 'reverse');

    for (let i = 0; i < commands.length; i++) {
      const cmd = commands[i];

      if (cmd.type === 'reverse') {
        const revEl = document.createElement('div');
        revEl.className = 'tspl-elem tspl-reverse';
        revEl.style.left = `${Math.round(cmd.x * scale)}px`;
        revEl.style.top = `${Math.round(cmd.y * scale)}px`;
        revEl.style.width = `${Math.round(cmd.width * scale)}px`;
        revEl.style.height = `${Math.round(cmd.height * scale)}px`;
        canvas.appendChild(revEl);

      } else if (cmd.type === 'box') {
        const boxEl = document.createElement('div');
        boxEl.className = 'tspl-elem tspl-box';
        boxEl.style.left = `${Math.round(cmd.x * scale)}px`;
        boxEl.style.top = `${Math.round(cmd.y * scale)}px`;
        boxEl.style.width = `${Math.round(cmd.width * scale)}px`;
        boxEl.style.height = `${Math.round(cmd.height * scale)}px`;
        boxEl.style.borderWidth = `${Math.max(1, Math.round((cmd.thickness || 1) * scale))}px`;
        canvas.appendChild(boxEl);

      } else if (cmd.type === 'bar') {
        const barEl = document.createElement('div');
        barEl.className = 'tspl-elem tspl-bar';
        barEl.style.left = `${Math.round(cmd.x * scale)}px`;
        barEl.style.top = `${Math.round(cmd.y * scale)}px`;
        barEl.style.width = `${Math.max(1, Math.round(cmd.width * scale))}px`;
        barEl.style.height = `${Math.max(1, Math.round(cmd.height * scale))}px`;
        canvas.appendChild(barEl);

      } else if (cmd.type === 'text') {
        const textEl = document.createElement('div');
        const isOverRev = reverseBoxes.some(r =>
          cmd.x >= r.x && cmd.x <= (r.x + r.width) &&
          cmd.y >= r.y && cmd.y <= (r.y + r.height + 15)
        );

        textEl.className = `tspl-elem tspl-text ${isOverRev ? 'on-reverse' : ''}`;
        textEl.style.left = `${Math.round(cmd.x * scale)}px`;
        textEl.style.top = `${Math.round(cmd.y * scale)}px`;

        // Calculate proportional font size
        let baseFontDots = 20;
        if (cmd.font === '1') baseFontDots = 12;
        else if (cmd.font === '2') baseFontDots = 18;
        else if (cmd.font === '3') baseFontDots = 24;
        else if (cmd.font === '4') baseFontDots = 32;
        else if (cmd.font === '5') baseFontDots = 48;

        const fontSizePx = Math.max(8, Math.round(baseFontDots * (cmd.yMul || 1) * scale * 0.95));
        textEl.style.fontSize = `${fontSizePx}px`;
        textEl.style.fontWeight = cmd.bold || cmd.font >= '3' ? '800' : '600';
        textEl.textContent = cmd.text || '';
        canvas.appendChild(textEl);

      } else if (cmd.type === 'qr') {
        const qrWrap = document.createElement('div');
        qrWrap.className = 'tspl-elem tspl-qr-wrap';
        qrWrap.style.left = `${Math.round(cmd.x * scale)}px`;
        qrWrap.style.top = `${Math.round(cmd.y * scale)}px`;

        // Estimate QR size in dots: cellwidth * moduleCount (~37 modules)
        const cellWidth = cmd.size || 4;
        const qrDots = Math.max(80, cellWidth * 37);
        const qrSizePx = Math.max(48, Math.round(qrDots * scale));

        qrWrap.style.width = `${qrSizePx}px`;
        qrWrap.style.height = `${qrSizePx}px`;

        const qrCanvas = document.createElement('canvas');
        qrCanvas.className = 'tspl-qr-canvas';
        qrWrap.appendChild(qrCanvas);
        canvas.appendChild(qrWrap);

        setTimeout(() => {
          QRCanvasRenderer.createQRCodeCanvas(cmd.content, qrCanvas, qrSizePx);
        }, 0);

      } else if (cmd.type === 'barcode') {
        const bcWrap = document.createElement('div');
        bcWrap.className = 'tspl-elem tspl-barcode-wrap';
        bcWrap.style.left = `${Math.round(cmd.x * scale)}px`;
        bcWrap.style.top = `${Math.round(cmd.y * scale)}px`;

        const bcHeightPx = Math.round((cmd.height || 60) * scale);
        bcWrap.innerHTML = `
          <div class="tspl-barcode-bars" style="font-size: ${Math.max(14, bcHeightPx * 0.75)}px;">|| | |||| | || |||| | |</div>
          <div class="tspl-barcode-text">${escapeHtml(cmd.content)}</div>
        `;
        canvas.appendChild(bcWrap);
      }
    }

    wrapper.appendChild(canvas);
    container.appendChild(wrapper);
    return;
  }

  // ─── STANDARD ESC/POS RECEIPT / LABEL PREVIEW ───
  const commands = parsed.commands || [];

  for (let i = 0; i < commands.length; i++) {
    const cmd = commands[i];

    if (cmd.type === 'text') {
      const p = document.createElement('div');
      p.className = `preview-text ${cmd.align || 'left'} ${cmd.bold ? 'bold' : ''} ${cmd.underline ? 'underline' : ''} size-${cmd.size || 'normal'}`;
      p.textContent = cmd.text || '\u00A0';
      container.appendChild(p);

    } else if (cmd.type === 'row') {
      const row = document.createElement('div');
      row.className = `preview-row ${cmd.bold ? 'bold' : ''}`;
      row.innerHTML = `<span>${escapeHtml(cmd.left)}</span><span>${escapeHtml(cmd.right)}</span>`;
      container.appendChild(row);

    } else if (cmd.type === 'divider') {
      const div = document.createElement('div');
      div.className = 'preview-divider';
      container.appendChild(div);

    } else if (cmd.type === 'qr') {
      const qrWrap = document.createElement('div');
      qrWrap.className = 'preview-qr-container';
      
      const canvas = document.createElement('canvas');
      canvas.className = 'preview-qr-canvas';
      qrWrap.appendChild(canvas);

      const caption = document.createElement('div');
      caption.style.fontSize = '9px';
      caption.style.color = '#64748b';
      caption.style.marginTop = '4px';
      caption.textContent = cmd.content;
      qrWrap.appendChild(caption);

      container.appendChild(qrWrap);

      setTimeout(() => {
        QRCanvasRenderer.createQRCodeCanvas(cmd.content, canvas, 130);
      }, 0);

    } else if (cmd.type === 'barcode') {
      const bcWrap = document.createElement('div');
      bcWrap.className = 'preview-barcode-container';
      bcWrap.innerHTML = `
        <div style="font-family: 'Libre Barcode 128', monospace; font-size: 28px; letter-spacing: 2px; line-height: 1;">|| | |||| | || |||| | |</div>
        <div style="font-size: 10px; font-weight: bold; margin-top: 2px;">${escapeHtml(cmd.content)}</div>
      `;
      container.appendChild(bcWrap);

    } else if (cmd.type === 'feed') {
      for (let f = 0; f < (cmd.lines || 1); f++) {
        const br = document.createElement('div');
        br.innerHTML = '&nbsp;';
        container.appendChild(br);
      }

    } else if (cmd.type === 'cut') {
      const cutLine = document.createElement('div');
      cutLine.className = 'preview-cut-indicator';
      container.appendChild(cutLine);
    }
  }
}

function renderHexInspector(bytes, annotations, chunks) {
  document.getElementById('statTotalBytes').textContent = bytes.length;
  document.getElementById('statTotalChunks').textContent = chunks.length;
  document.getElementById('statCommandsCount').textContent = annotations.length;

  const tbody = document.getElementById('commandTableBody');
  tbody.innerHTML = '';

  const fragment = document.createDocumentFragment();
  for (let i = 0; i < annotations.length; i++) {
    const ann = annotations[i];
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>0x${ann.offset.toString(16).padStart(3, '0').toUpperCase()}</td>
      <td class="hex-col">${escapeHtml(ann.hex.slice(0, 18))}${ann.hex.length > 18 ? '…' : ''}</td>
      <td class="desc-col">${escapeHtml(ann.description)}</td>
    `;
    fragment.appendChild(tr);
  }
  tbody.appendChild(fragment);
}

// ========================================================
// PATH A: WEB BLUETOOTH (BLE) ROBUST IMPLEMENTATION
// ========================================================

/**
 * Scan for Web Bluetooth Printer with exhaustive optionalServices list
 */
async function scanBluetoothPrinter() {
  if (!navigator.bluetooth) {
    log('Web Bluetooth is not supported in this browser. Please use Chrome/Edge on localhost or HTTPS.', 'error');
    alert('Web Bluetooth is not available in your current browser. Please open in Google Chrome or Microsoft Edge.');
    return;
  }

  log('Opening Bluetooth device scan dialog with full printer service list...', 'info');

  try {
    const optionalServices = KNOWN_BLE_SERVICES.map(s => s.uuid);
    
    // Add short 16-bit UUID representations if supported
    const shortUuids = [0xff00, 0xfee7, 0xfff0, 0xffe0, 0x18f0, 0xfee0, 0xae30, 0xae00, 0xff80, 0xffff, 0x18f1];
    shortUuids.forEach(u => {
      if (!optionalServices.includes(u)) optionalServices.push(u);
    });

    const customService = document.getElementById('customServiceInput').value.trim().toLowerCase();
    if (customService && !optionalServices.includes(customService)) {
      optionalServices.push(customService);
    }

    const device = await navigator.bluetooth.requestDevice({
      acceptAllDevices: true,
      optionalServices: optionalServices
    });

    state.bleDevice = device;
    log(`Selected Bluetooth device: "${device.name || 'Unnamed Device'}" (ID: ${device.id})`, 'success');

    device.addEventListener('gattserverdisconnected', onBluetoothDisconnected);

    await connectBluetoothDevice(device);

  } catch (err) {
    if (err.name === 'NotFoundError') {
      log('Bluetooth scan cancelled by user.', 'info');
    } else {
      log(`Bluetooth scan error: ${err.message}`, 'error');
    }
  }
}

/**
 * Connect to GATT Server & Discover Primary Services
 */
async function connectBluetoothDevice(device) {
  const pill = document.getElementById('connectionStatusPill');
  const pillText = document.getElementById('connectionStatusText');

  pill.className = 'status-pill connecting';
  pillText.textContent = 'Connecting BLE...';

  try {
    log(`Connecting to GATT server on "${device.name || 'Printer'}"...`, 'info');
    const server = await device.gatt.connect();
    state.bleServer = server;
    log('GATT Server connected successfully!', 'success');

    log('Discovering primary GATT services...', 'info');
    const services = await server.getPrimaryServices();
    state.discoveredServices = services;
    log(`Discovered ${services.length} GATT service(s).`, 'info');

    const serviceSelect = document.getElementById('bleServiceSelect');
    serviceSelect.innerHTML = '';

    let bestPrinterService = null;

    services.forEach((service) => {
      const uuidLower = service.uuid.toLowerCase();
      const isExcluded = EXCLUDED_GATT_SERVICES.includes(uuidLower);
      const known = KNOWN_BLE_SERVICES.find(k => k.uuid.toLowerCase() === uuidLower);
      const label = known ? `✔ ${known.name} (${service.uuid.slice(0, 8)}...)` : `Service: ${service.uuid.slice(0, 8)}...`;

      const opt = document.createElement('option');
      opt.value = service.uuid;
      opt.textContent = label;
      serviceSelect.appendChild(opt);

      // Prioritize known printer services over generic GATT
      if (!bestPrinterService && !isExcluded) {
        bestPrinterService = service;
        opt.selected = true;
      }
    });

    const activeService = bestPrinterService || services[0];
    if (activeService) {
      await selectBleService(activeService);
    }

    pill.className = 'status-pill connected';
    pillText.textContent = `BLE: ${device.name || 'Connected'}`;

    document.getElementById('bleDeviceInfoBox').style.display = 'block';
    document.getElementById('bleDeviceName').textContent = device.name || 'Unknown BLE Printer';

    // ── Auto-detect OFFNOVA / 4BARCODE 2043PB label printers ──
    // These printers ONLY understand TSPL (TSC Printer Language), not ESC/POS.
    // They connect via Nordic UART service but require TSPL commands.
    const devName = (device.name || '').toUpperCase();
    const is4BarcodePrinter = devName.includes('2043') || devName.includes('4B-') || devName.includes('OFFNOVA');
    
    if (is4BarcodePrinter) {
      log('🏷 Auto-detected OFFNOVA / 4BARCODE 2043PB label printer! Switching to TSPL protocol.', 'success');
      state.protocol = 'tspl';
      const protocolSelect = document.getElementById('printerProtocolSelect');
      if (protocolSelect) protocolSelect.value = 'tspl';
      
      // Increase BLE chunk size — Nordic UART supports up to ~240 bytes per write
      state.chunkSize = 100;
      const chunkInput = document.getElementById('chunkSizeInput');
      if (chunkInput) chunkInput.value = '100';
      
      // Increase chunk delay for BLE reliability with TSPL
      state.chunkDelay = 30;
      const delayInput = document.getElementById('chunkDelayInput');
      if (delayInput) delayInput.value = '30';
      
      // Recompile current XML as TSPL
      onEditorChanged();
      log('Protocol set to TSPL. Label template will now generate TSPL commands instead of ESC/POS.', 'info');
    }

  } catch (err) {
    pill.className = 'status-pill';
    pillText.textContent = 'BLE: Disconnected';
    log(`GATT Connection Failed: ${err.message}`, 'error');
  }
}

/**
 * Inspect characteristics and auto-select writable print endpoint
 */
async function selectBleService(service) {
  state.bleService = service;
  document.getElementById('bleActiveService').textContent = service.uuid.slice(0, 8) + '...';
  log(`Inspecting characteristics for service ${service.uuid}...`, 'info');

  try {
    const characteristics = await service.getCharacteristics();
    state.discoveredCharacteristics = characteristics;
    log(`Discovered ${characteristics.length} characteristic(s).`, 'info');

    const charSelect = document.getElementById('bleCharSelect');
    charSelect.innerHTML = '';

    let bestWritableChar = null;

    characteristics.forEach((char) => {
      const props = char.properties;
      const canWrite = props.write || props.writeWithoutResponse;
      const propDesc = [
        props.write ? 'write' : '',
        props.writeWithoutResponse ? 'writeNoResp' : '',
        props.read ? 'read' : '',
        props.notify ? 'notify' : ''
      ].filter(Boolean).join(', ');

      const opt = document.createElement('option');
      opt.value = char.uuid;
      opt.textContent = `${char.uuid.slice(0, 8)}... [${propDesc}] ${canWrite ? '✔ (Writable)' : ''}`;
      charSelect.appendChild(opt);

      if (!bestWritableChar && canWrite) {
        bestWritableChar = char;
        opt.selected = true;
      }
    });

    state.bleCharacteristic = bestWritableChar || characteristics[0];
    if (state.bleCharacteristic) {
      const props = state.bleCharacteristic.properties;
      const propStr = `${props.write ? 'write ' : ''}${props.writeWithoutResponse ? 'writeWithoutResponse' : ''}`.trim();
      document.getElementById('bleActiveChar').textContent = state.bleCharacteristic.uuid.slice(0, 8) + '...';
      document.getElementById('bleActiveProps').textContent = propStr || 'read-only';
      log(`Active write characteristic selected: ${state.bleCharacteristic.uuid} [${propStr}]`, 'success');
    }

  } catch (err) {
    log(`Error fetching characteristics: ${err.message}`, 'error');
  }
}

async function onBleServiceChanged() {
  const selectedUuid = document.getElementById('bleServiceSelect').value;
  if (!state.bleServer) return;
  try {
    const service = await state.bleServer.getPrimaryService(selectedUuid);
    await selectBleService(service);
  } catch (err) {
    log(`Could not switch service: ${err.message}`, 'error');
  }
}

function onBleCharChanged() {
  const selectedUuid = document.getElementById('bleCharSelect').value;
  const found = state.discoveredCharacteristics.find(c => c.uuid.toLowerCase() === selectedUuid.toLowerCase());
  if (found) {
    state.bleCharacteristic = found;
    const props = found.properties;
    const propStr = `${props.write ? 'write ' : ''}${props.writeWithoutResponse ? 'writeWithoutResponse' : ''}`.trim();
    document.getElementById('bleActiveChar').textContent = found.uuid.slice(0, 8) + '...';
    document.getElementById('bleActiveProps').textContent = propStr;
    log(`Selected characteristic: ${found.uuid} [${propStr}]`, 'info');
  }
}

function disconnectBluetooth() {
  if (state.bleDevice && state.bleDevice.gatt.connected) {
    state.bleDevice.gatt.disconnect();
    log('Bluetooth device disconnected manually.', 'info');
  }
}

function onBluetoothDisconnected() {
  log('Bluetooth device disconnected.', 'warn');
  const pill = document.getElementById('connectionStatusPill');
  const pillText = document.getElementById('connectionStatusText');
  pill.className = 'status-pill';
  pillText.textContent = 'Printer: Disconnected';
  document.getElementById('bleDeviceInfoBox').style.display = 'none';
  state.bleServer = null;
  state.bleService = null;
  state.bleCharacteristic = null;
}

/**
 * Send bytes via Web Bluetooth with adaptive write modes
 */
async function sendViaBluetooth(bytes, onProgress) {
  if (!state.bleDevice || !state.bleDevice.gatt.connected) {
    throw new Error('Printer is not connected. Click "Scan for Bluetooth Printer" first.');
  }

  if (!state.bleCharacteristic) {
    throw new Error('No writable GATT characteristic selected.');
  }

  const chunkSize = parseInt(document.getElementById('chunkSizeInput').value, 10) || 20;
  const chunkDelay = parseInt(document.getElementById('chunkDelayInput').value, 10) || 20;
  const writeModeSetting = document.getElementById('bleWriteModeSelect')?.value || 'auto';
  const char = state.bleCharacteristic;

  const totalChunks = Math.ceil(bytes.length / chunkSize);
  log(`Streaming ${bytes.length} bytes in ${totalChunks} chunks of ${chunkSize} bytes (write mode: ${writeModeSetting})...`, 'info');

  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.slice(i, i + chunkSize);

    if (writeModeSetting === 'withResponse') {
      if (typeof char.writeValueWithResponse === 'function') {
        await char.writeValueWithResponse(chunk);
      } else {
        await char.writeValue(chunk);
      }
    } else if (writeModeSetting === 'withoutResponse') {
      if (typeof char.writeValueWithoutResponse === 'function') {
        await char.writeValueWithoutResponse(chunk);
      } else {
        await char.writeValue(chunk);
      }
    } else {
      // Auto mode: try writeWithoutResponse if supported, fallback to writeValue
      try {
        if (char.properties.writeWithoutResponse && typeof char.writeValueWithoutResponse === 'function') {
          await char.writeValueWithoutResponse(chunk);
        } else {
          await char.writeValue(chunk);
        }
      } catch (writeErr) {
        log(`writeWithoutResponse failed, falling back to writeValue: ${writeErr.message}`, 'warn');
        await char.writeValue(chunk);
      }
    }

    const currentChunkIdx = Math.floor(i / chunkSize) + 1;
    const progress = Math.round((currentChunkIdx / totalChunks) * 100);
    if (onProgress) onProgress(progress);

    if (chunkDelay > 0 && i + chunkSize < bytes.length) {
      await new Promise(r => setTimeout(r, chunkDelay));
    }
  }
}

// ========================================================
// PATH B: DIRECT WEB SERIAL API (CHROME / EDGE NATIVE USB & BT COM)
// ========================================================

async function connectWebSerial() {
  if (!navigator.serial) {
    alert('Web Serial API is not supported in this browser. Use Google Chrome or MS Edge.');
    return;
  }

  try {
    log('Opening Web Serial Port Chooser (Select USB printer or Bluetooth COM port)...', 'info');
    const port = await navigator.serial.requestPort();
    const baudRate = parseInt(document.getElementById('webSerialBaudSelect').value, 10) || 9600;

    log(`Opening serial port at ${baudRate} baud with DTR/RTS flow signals...`, 'info');
    await port.open({
      baudRate: baudRate,
      dataBits: 8,
      stopBits: 1,
      parity: 'none',
      flowControl: 'none'
    });

    try {
      await port.setSignals({ dataTerminalReady: true, requestToSend: true });
    } catch (sigErr) {
      console.warn('Set signals warning:', sigErr);
    }

    state.webSerialPort = port;

    const pill = document.getElementById('connectionStatusPill');
    const pillText = document.getElementById('connectionStatusText');
    pill.className = 'status-pill connected';
    pillText.textContent = `Serial: Connected (${baudRate} baud)`;

    document.getElementById('webSerialInfoBox').style.display = 'block';
    log(`Web Serial Connected successfully @ ${baudRate} baud!`, 'success');

  } catch (err) {
    if (err.name === 'NotFoundError') {
      log('Web Serial port selection cancelled.', 'info');
    } else {
      log(`Web Serial Connection Error: ${err.message}`, 'error');
    }
  }
}

async function disconnectWebSerial() {
  if (state.webSerialPort) {
    try {
      await state.webSerialPort.close();
      log('Web Serial port closed.', 'info');
    } catch (e) {
      log(`Error closing port: ${e.message}`, 'warn');
    }
    state.webSerialPort = null;
    document.getElementById('webSerialInfoBox').style.display = 'none';
    const pill = document.getElementById('connectionStatusPill');
    const pillText = document.getElementById('connectionStatusText');
    pill.className = 'status-pill';
    pillText.textContent = 'Printer: Disconnected';
  }
}

async function sendViaWebSerial(bytes, onProgress) {
  if (!state.webSerialPort || !state.webSerialPort.writable) {
    throw new Error('Web Serial port is not open. Click "Connect Web Serial (USB/COM)" first.');
  }

  const writer = state.webSerialPort.writable.getWriter();
  try {
    log(`Writing ${bytes.length} bytes to Web Serial port...`, 'info');
    await writer.write(bytes);
    if (onProgress) onProgress(100);
  } finally {
    writer.releaseLock();
  }
}

// ========================================================
// PATH C: DIRECT WEBUSB API
// ========================================================

async function connectWebUSB() {
  if (!navigator.usb) {
    alert('WebUSB API is not supported in this browser. Use Google Chrome or MS Edge.');
    return;
  }

  try {
    log('Opening WebUSB device picker...', 'info');
    const device = await navigator.usb.requestDevice({ filters: [] });
    await device.open();
    await device.selectConfiguration(1);
    await device.claimInterface(0);

    // Find bulk OUT endpoint
    const iface = device.configuration.interfaces[0];
    const alternate = iface.alternates[0];
    const outEndpoint = alternate.endpoints.find(e => e.direction === 'out' && e.type === 'bulk');

    if (!outEndpoint) {
      throw new Error('No bulk OUT endpoint found on USB interface.');
    }

    state.webUsbDevice = device;
    state.webUsbEndpoint = outEndpoint.endpointNumber;

    const pill = document.getElementById('connectionStatusPill');
    const pillText = document.getElementById('connectionStatusText');
    pill.className = 'status-pill connected';
    pillText.textContent = `USB: ${device.productName || 'Connected'}`;

    document.getElementById('webUsbInfoBox').style.display = 'block';
    document.getElementById('webUsbName').textContent = device.productName || `USB Device (${device.vendorId}:${device.productId})`;
    log(`WebUSB Connected to "${device.productName || 'Printer'}" (Endpoint: ${outEndpoint.endpointNumber})`, 'success');

  } catch (err) {
    if (err.name === 'NotFoundError') {
      log('WebUSB device selection cancelled.', 'info');
    } else {
      log(`WebUSB Error: ${err.message}`, 'error');
    }
  }
}

async function disconnectWebUSB() {
  if (state.webUsbDevice) {
    try {
      await state.webUsbDevice.close();
      log('WebUSB disconnected.', 'info');
    } catch (e) {}
    state.webUsbDevice = null;
    state.webUsbEndpoint = null;
    document.getElementById('webUsbInfoBox').style.display = 'none';
    const pill = document.getElementById('connectionStatusPill');
    const pillText = document.getElementById('connectionStatusText');
    pill.className = 'status-pill';
    pillText.textContent = 'Printer: Disconnected';
  }
}

async function sendViaWebUSB(bytes, onProgress) {
  if (!state.webUsbDevice || !state.webUsbDevice.opened) {
    throw new Error('WebUSB device is not opened. Click "Connect Direct WebUSB" first.');
  }

  const endpoint = state.webUsbEndpoint || 1;
  log(`Sending ${bytes.length} bytes to USB bulk OUT endpoint ${endpoint}...`, 'info');
  await state.webUsbDevice.transferOut(endpoint, bytes);
  if (onProgress) onProgress(100);
}

// ========================================================
// PATH D: SERIAL BRIDGE (NODE.JS SERVER)
// ========================================================

async function checkBridgeStatus() {
  const pill = document.getElementById('bridgeStatusPill');
  const text = document.getElementById('bridgeStatusText');

  try {
    const res = await fetch('/api/status');
    if (res.ok) {
      const data = await res.json();
      state.bridgeAvailable = true;
      pill.className = 'status-pill connected';
      text.textContent = 'Bridge: Online';
      log(`Connected to Local Bridge Server (Platform: ${data.platform}, Node: ${data.nodeVersion})`, 'success');
    } else {
      throw new Error('Bridge returned ' + res.status);
    }
  } catch (err) {
    state.bridgeAvailable = false;
    pill.className = 'status-pill';
    text.textContent = 'Bridge: Offline';
    log('Local bridge server is offline. (Use Path A, B, or C for direct in-browser printing).', 'info');
  }
}

async function fetchSerialPorts() {
  const portSelect = document.getElementById('serialPortSelect');
  portSelect.innerHTML = '<option value="">Scanning COM ports...</option>';

  try {
    const res = await fetch('/api/ports');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const ports = data.ports || [];
    state.availablePorts = ports;

    portSelect.innerHTML = '';
    if (ports.length === 0) {
      portSelect.innerHTML = '<option value="">No COM ports found. Pair in Windows Bluetooth Settings.</option>';
      return;
    }

    ports.forEach((p) => {
      const opt = document.createElement('option');
      opt.value = p.path;
      opt.textContent = `${p.path} - ${p.friendlyName || p.manufacturer || 'Serial Port'}`;
      portSelect.appendChild(opt);
    });

    state.selectedPort = ports[0].path;
    log(`Bridge found ${ports.length} COM port(s): ${ports.map(p => p.path).join(', ')}`, 'info');

  } catch (err) {
    portSelect.innerHTML = '<option value="">Bridge Error</option>';
  }
}

async function testSerialBridge() {
  await checkBridgeStatus();
  if (state.bridgeAvailable) {
    await fetchSerialPorts();
  }
}

async function sendViaSerialBridge(port, baudRate, bytes) {
  const rawBytesArray = Array.from(bytes);
  const res = await fetch('/api/print', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      port: port,
      baudRate: baudRate,
      rawBytes: rawBytesArray
    })
  });

  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return data;
}

// ========================================================
// 1-CLICK QUICK DIAGNOSTIC HARDWARE TESTS
// ========================================================

async function runQuickTest(testType) {
  log(`--- Running Diagnostic Test: [${testType.toUpperCase()}] ---`, 'info');
  let testBytes;

  if (testType === 'feed') {
    // 3 simple line feeds
    testBytes = new Uint8Array([0x0A, 0x0A, 0x0A]);
    log('Sending 3 Line Feeds (0x0A 0x0A 0x0A) to test motor movement...', 'info');

  } else if (testType === 'text') {
    // Init + Text + Feeds
    const builder = new ESCPOSBuilder();
    builder.init()
      .setAlign('center')
      .setBold(true)
      .setSize('double')
      .textLine('TEST PRINT OK')
      .setSize('normal')
      .setBold(false)
      .textLine(`Thermal Studio - ${new Date().toLocaleTimeString()}`)
      .textLine('ESC/POS Text Engine Verified')
      .feed(4);
    testBytes = builder.getBytes();

  } else if (testType === 'qr_raster') {
    // Universal 1-bit raster bitmap QR
    const builder = new ESCPOSBuilder({ qrMode: 'raster' });
    builder.init()
      .setAlign('center')
      .setBold(true)
      .textLine('1-BIT RASTER QR TEST')
      .qrCodeRaster('https://thermal.print.test', { moduleSize: 5, align: 'center' })
      .textLine('Scan to Verify')
      .feed(4);
    testBytes = builder.getBytes();

  } else if (testType === 'tspl') {
    // Standard TSPL label commands for 4BARCODE/OFFNOVA 2043PB (50x50mm, 2mm gap)
    const tsplStr = `SIZE 50 mm, 50 mm\r\nGAP 2 mm, 0 mm\r\nDIRECTION 1\r\nCLS\r\nTEXT 60,30,"3",0,1,1,"TSPL TEST OK"\r\nBAR 20,80,360,2\r\nTEXT 60,100,"2",0,1,1,"4BARCODE 2043PB"\r\nTEXT 60,140,"2",0,1,1,"${new Date().toLocaleTimeString()}"\r\nQRCODE 120,180,M,5,A,0,"TSPL-LABEL-OK"\r\nPRINT 1,1\r\n`;
    testBytes = new TextEncoder().encode(tsplStr);
    log('Sending TSPL Label Commands (SIZE 50 mm, 50 mm / GAP 2 mm / CLS / PRINT 1,1)...', 'info');

  } else if (testType === 'beep') {
    // Buzzer ESC B 2 2
    testBytes = new Uint8Array([0x1B, 0x42, 0x02, 0x02]);
    log('Sending Buzzer Command (ESC B 2 2)...', 'info');

  } else if (testType === 'cut') {
    // Feed and Full Cut
    testBytes = new Uint8Array([0x1B, 0x64, 0x03, 0x1D, 0x56, 0x00]);
    log('Sending Paper Feed & Cut (GS V 0x00)...', 'info');
  }

  try {
    await dispatchBytesToActivePath(testBytes);
    log(`✔ Test "${testType}" sent successfully! (${testBytes.length} bytes)`, 'success');
  } catch (err) {
    log(`✖ Test "${testType}" failed: ${err.message}`, 'error');
    alert(`Test failed: ${err.message}`);
  }
}

// ========================================================
// PRINT EXECUTION DISPATCHER
// ========================================================

async function executePrintJob() {
  if (state.isPrinting) {
    log('A print job is already in progress.', 'warn');
    return;
  }

  if (!state.compiledBytes || state.compiledBytes.length === 0) {
    log('Print buffer is empty. Please enter or load valid XML.', 'warn');
    return;
  }

  const btnPrint = document.getElementById('btnPrint');
  const progressContainer = document.getElementById('progressBarContainer');
  const progressBar = document.getElementById('progressBarFill');

  state.isPrinting = true;
  btnPrint.disabled = true;
  progressContainer.style.display = 'block';
  progressBar.style.width = '0%';

  const totalBytes = state.compiledBytes.length;
  log(`Starting print job: ${totalBytes} bytes via Path ${state.currentPath} (Protocol: ${state.protocol})...`, 'info');

  try {
    await dispatchBytesToActivePath(state.compiledBytes, (progress) => {
      progressBar.style.width = `${progress}%`;
    });
    log(`✔ Successfully printed ${totalBytes} bytes!`, 'success');

  } catch (err) {
    log(`✖ Print Job Failed: ${err.message}`, 'error');
    alert(`Print Failed: ${err.message}`);
  } finally {
    state.isPrinting = false;
    btnPrint.disabled = false;
    setTimeout(() => {
      progressContainer.style.display = 'none';
      progressBar.style.width = '0%';
    }, 1200);
  }
}

async function executeXpmlPrintJob() {
  if (state.isPrinting) {
    log('A print job is already in progress.', 'warn');
    return;
  }

  if (!state.compiledBytes || state.compiledBytes.length === 0) {
    log('XPML print buffer is empty. Please enter or load valid XPML script.', 'warn');
    return;
  }

  const btnPrint = document.getElementById('btnXpmlPrint');
  const progressContainer = document.getElementById('xpmlProgressBarContainer');
  const progressBar = document.getElementById('xpmlProgressBarFill');

  state.isPrinting = true;
  if (btnPrint) btnPrint.disabled = true;
  if (progressContainer) progressContainer.style.display = 'block';
  if (progressBar) progressBar.style.width = '0%';

  const totalBytes = state.compiledBytes.length;
  log(`Starting XPML Direct Print: ${totalBytes} bytes (${state.labelWidthMm}x${state.labelHeightMm}mm) via Path ${state.currentPath}...`, 'info');

  try {
    await dispatchBytesToActivePath(state.compiledBytes, (progress) => {
      if (progressBar) progressBar.style.width = `${progress}%`;
    });
    log(`✔ Successfully printed XPML label (${totalBytes} bytes)!`, 'success');

  } catch (err) {
    log(`✖ XPML Print Failed: ${err.message}`, 'error');
    alert(`XPML Print Failed: ${err.message}`);
  } finally {
    state.isPrinting = false;
    if (btnPrint) btnPrint.disabled = false;
    setTimeout(() => {
      if (progressContainer) progressContainer.style.display = 'none';
      if (progressBar) progressBar.style.width = '0%';
    }, 1200);
  }
}

/**
 * Unified Raw Byte Dispatcher across Path A, B, C, D
 */
async function dispatchBytesToActivePath(bytes, onProgress) {
  if (state.currentPath === 'A') {
    await sendViaBluetooth(bytes, onProgress);
  } else if (state.currentPath === 'B') {
    await sendViaWebSerial(bytes, onProgress);
  } else if (state.currentPath === 'C') {
    await sendViaWebUSB(bytes, onProgress);
  } else if (state.currentPath === 'D') {
    const selectedPort = document.getElementById('serialPortSelect').value;
    const baudRate = parseInt(document.getElementById('serialBaudSelect').value, 10) || 9600;
    if (!selectedPort) throw new Error('Please select a COM port for Bridge printing.');
    await sendViaSerialBridge(selectedPort, baudRate, bytes);
    if (onProgress) onProgress(100);
  }
}

async function sendCustomHex() {
  const hexInput = document.getElementById('rawHexInput').value.trim();
  if (!hexInput) return;

  const cleanHex = hexInput.replace(/[^0-9a-fA-F]/g, '');
  if (cleanHex.length % 2 !== 0) {
    log('Invalid hex length: must be even number of hex characters.', 'error');
    return;
  }

  const bytes = new Uint8Array(cleanHex.match(/.{1,2}/g).map(byte => parseInt(byte, 16)));
  log(`Sending raw custom hex: [${cleanHex}] (${bytes.length} bytes)...`, 'info');

  try {
    await dispatchBytesToActivePath(bytes);
    log('Custom hex command sent successfully!', 'success');
  } catch (err) {
    log(`Failed to send custom hex: ${err.message}`, 'error');
  }
}

// ========================================================
// LOGGING CONSOLE HELPER
// ========================================================

function log(message, level = 'info') {
  const consoleEl = document.getElementById('consoleOutput');
  if (!consoleEl) return;

  const time = new Date().toLocaleTimeString();
  const entry = document.createElement('div');
  entry.className = `log-entry ${level}`;
  entry.innerHTML = `<span class="log-time">[${time}]</span> <span class="log-msg">${escapeHtml(message)}</span>`;
  consoleEl.appendChild(entry);
  consoleEl.scrollTop = consoleEl.scrollHeight;
}

function clearLogs() {
  const consoleEl = document.getElementById('consoleOutput');
  if (consoleEl) consoleEl.innerHTML = '';
}

function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
