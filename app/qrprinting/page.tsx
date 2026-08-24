'use client';

import { useCallback, useEffect, useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import styles from './qrprinting.module.css';
import * as parserLib from '@/lib/xml-parser';
import type { ParsedAst, PrintCommand } from '@/lib/xml-parser';
import { ESCPOSBuilder, type HexAnnotation } from '@/lib/escpos-builder';
import { createQRCodeCanvas } from '@/lib/qr-canvas';
import * as conn from '@/lib/printer/connection';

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

const SAMPLE_XML_MAP: Record<string, string> = {
  label50x50: '/samples/label-50x50.xml',
  receipt: '/samples/receipt-simple.xml',
  shipping: '/samples/label-shipping.xml',
  product: '/samples/label-product.xml',
  generic: '/samples/generic-doc.xml'
};

const SAMPLE_XPML_MAP: Record<string, string> = {
  vcard76x50: '/samples/xpml-vcard-76x50.xml',
  eventPass: '/samples/xpml-event-pass.xml',
  shipping: '/samples/xpml-shipping.xml',
  badge50x30: '/samples/xpml-badge.xml'
};

type PathId = 'A' | 'B' | 'C' | 'D';
type StudioTab = 'xml' | 'xpml';
type PreviewTab = 'preview' | 'hex';
type LogLevel = 'info' | 'success' | 'warn' | 'error';
type ConnState = 'idle' | 'connecting' | 'connected';

interface LogEntry {
  id: number;
  time: string;
  level: LogLevel;
  msg: string;
}

function QrPreviewCanvas({ content, size, className }: { content: string; size: number; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (ref.current) createQRCodeCanvas(content, ref.current, size);
  }, [content, size]);
  return <canvas ref={ref} className={className} />;
}

export default function QrPrintingPage() {
  // ── Navigation state ──
  const [currentPath, setCurrentPath] = useState<PathId>('A');
  const [activeStudioTab, setActiveStudioTab] = useState<StudioTab>('xml');
  const [activePreviewTab, setActivePreviewTab] = useState<PreviewTab>('preview');

  // ── Path A: Web Bluetooth ──
  const bleDeviceRef = useRef<BluetoothDevice | null>(null);
  const bleServerRef = useRef<BluetoothRemoteGATTServer | null>(null);
  const bleServicesRef = useRef<BluetoothRemoteGATTService[]>([]);
  const bleCharsRef = useRef<BluetoothRemoteGATTCharacteristic[]>([]);
  const bleCharacteristicRef = useRef<BluetoothRemoteGATTCharacteristic | null>(null);
  const [bleServiceOptions, setBleServiceOptions] = useState<conn.BleServiceOption[]>([]);
  const [bleCharOptions, setBleCharOptions] = useState<conn.BleCharacteristicOption[]>([]);
  const [selectedBleServiceUuid, setSelectedBleServiceUuid] = useState('');
  const [selectedBleCharUuid, setSelectedBleCharUuid] = useState('');
  const [customServiceUuid, setCustomServiceUuid] = useState('');
  const [bleWriteMode, setBleWriteMode] = useState<conn.BleWriteMode>('auto');
  const [bleConnected, setBleConnected] = useState(false);
  const [bleDeviceName, setBleDeviceName] = useState('XP-Q600');
  const [bleActiveServiceLabel, setBleActiveServiceLabel] = useState('---');
  const [bleActiveCharLabel, setBleActiveCharLabel] = useState('---');
  const [bleActivePropsLabel, setBleActivePropsLabel] = useState('---');

  // ── Path B: Direct Web Serial ──
  const webSerialPortRef = useRef<SerialPort | null>(null);
  const [webSerialBaud, setWebSerialBaud] = useState(9600);
  const [webSerialConnected, setWebSerialConnected] = useState(false);

  // ── Path C: Direct WebUSB ──
  const webUsbConnRef = useRef<conn.WebUSBConnection | null>(null);
  const [webUsbConnected, setWebUsbConnected] = useState(false);
  const [webUsbName, setWebUsbName] = useState('---');

  // ── Path D: Serial bridge ──
  const [bridgeAvailable, setBridgeAvailable] = useState(false);
  const [bridgeStatusLabel, setBridgeStatusLabel] = useState('Bridge: Checking...');
  const [bridgeStatusState, setBridgeStatusState] = useState<ConnState>('idle');
  const [availablePorts, setAvailablePorts] = useState<conn.SerialPortInfo[]>([]);
  const [selectedPort, setSelectedPort] = useState('');
  const [selectedBaudRate, setSelectedBaudRate] = useState(9600);

  // ── Unified connection status pill ──
  const [connectionStatus, setConnectionStatus] = useState<{ label: string; state: ConnState }>({ label: 'Printer: Disconnected', state: 'idle' });

  // ── Print settings ──
  const [protocol, setProtocol] = useState<'escpos' | 'tspl'>('escpos');
  const [qrMode, setQrMode] = useState<'raster' | 'native'>('raster');
  const [mediaType, setMediaType] = useState<'continuous' | 'gap' | 'blackmark'>('gap');
  const [paperWidth, setPaperWidth] = useState(48);
  const [labelPreset, setLabelPreset] = useState('50x50');
  const [labelWidthMm, setLabelWidthMm] = useState(50);
  const [labelHeightMm, setLabelHeightMm] = useState(50);
  const [cutMode, setCutMode] = useState('none');
  const [chunkSize, setChunkSize] = useState(20);
  const [chunkDelay, setChunkDelay] = useState(25);
  const [genericMode, setGenericMode] = useState(false);

  // ── Editors ──
  const [xmlValue, setXmlValue] = useState('');
  const [xpmlValue, setXpmlValue] = useState(DEFAULT_XPML_SCRIPT);
  const [xmlDragOver, setXmlDragOver] = useState(false);
  const [xpmlDragOver, setXpmlDragOver] = useState(false);

  // ── Compiled output ──
  const [parsedAst, setParsedAst] = useState<ParsedAst | null>(null);
  const [compiledBytes, setCompiledBytes] = useState<Uint8Array>(new Uint8Array(0));
  const [compiledAnnotations, setCompiledAnnotations] = useState<HexAnnotation[]>([]);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [xpmlSpec, setXpmlSpec] = useState({ size: '76.0 × 50.0 mm', dots: '(608 × 400 dots)', gap: '2.0 mm', dir: '1 (Normal)', objects: '' });

  // ── Print jobs ──
  const [isPrinting, setIsPrinting] = useState(false);
  const [printProgress, setPrintProgress] = useState<number | null>(null);
  const [xpmlPrintProgress, setXpmlPrintProgress] = useState<number | null>(null);
  const [rawHexInput, setRawHexInput] = useState('');

  // ── Log console ──
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const logIdRef = useRef(0);
  const consoleRef = useRef<HTMLDivElement>(null);

  const log = useCallback((msg: string, level: LogLevel = 'info') => {
    setLogs((prev) => [...prev, { id: ++logIdRef.current, time: new Date().toLocaleTimeString(), level, msg }]);
  }, []);

  useEffect(() => {
    if (consoleRef.current) consoleRef.current.scrollTop = consoleRef.current.scrollHeight;
  }, [logs]);

  // ── Compile pipeline ──
  const compileXml = useCallback(() => {
    try {
      const parseMode = genericMode ? 'generic' : 'smart';
      const parsed = parserLib.parse(xmlValue, { parseMode });
      setParsedAst(parsed);
      setPreviewError(null);

      let effMediaType = mediaType;
      if (parsed.mediaType && parsed.mediaType !== mediaType) {
        effMediaType = parsed.mediaType as typeof mediaType;
        setMediaType(effMediaType);
      }
      let effWidth = labelWidthMm;
      let effHeight = labelHeightMm;
      if (parsed.widthMm) {
        effWidth = parsed.widthMm;
        setLabelWidthMm(parsed.widthMm);
      }
      if (parsed.heightMm) {
        effHeight = parsed.heightMm;
        setLabelHeightMm(parsed.heightMm);
      }

      const builder = new ESCPOSBuilder({ paperWidth, mediaType: effMediaType, protocol, qrMode });
      builder.compileFromAST(parsed, { cutMode, paperWidth, labelWidthMm: effWidth, labelHeightMm: effHeight, mediaType: effMediaType, protocol, qrMode });

      setCompiledBytes(builder.getBytes());
      setCompiledAnnotations(builder.getAnnotations());
    } catch (err) {
      setPreviewError((err as Error).message);
    }
  }, [xmlValue, genericMode, protocol, qrMode, paperWidth, mediaType, labelWidthMm, labelHeightMm, cutMode]);

  const compileXpml = useCallback(() => {
    try {
      const parsed = parserLib.parse(xpmlValue);
      setParsedAst(parsed);
      setPreviewError(null);
      setProtocol('tspl');
      setMediaType('gap');

      const widthMm = parsed.widthMm || 76;
      const heightMm = parsed.heightMm || 50;
      const gapMm = parsed.gapMm !== undefined ? parsed.gapMm : 2;
      const direction = parsed.direction !== undefined ? parsed.direction : 1;

      setLabelWidthMm(widthMm);
      setLabelHeightMm(heightMm);

      const parts: string[] = [];
      if (parsed.stats) {
        if (parsed.stats.qrCount > 0) parts.push(`${parsed.stats.qrCount} QR`);
        if (parsed.stats.textCount > 0) parts.push(`${parsed.stats.textCount} Text`);
        if (parsed.stats.barCount > 0) parts.push(`${parsed.stats.barCount} Bar`);
        if (parsed.stats.reverseCount > 0) parts.push(`${parsed.stats.reverseCount} Reverse`);
        if (parsed.stats.boxCount > 0) parts.push(`${parsed.stats.boxCount} Box`);
        if (parsed.stats.barcodeCount > 0) parts.push(`${parsed.stats.barcodeCount} Barcode`);
      }

      setXpmlSpec({
        size: `${widthMm.toFixed(1)} × ${heightMm.toFixed(1)} mm`,
        dots: `(${Math.round(widthMm * 8)} × ${Math.round(heightMm * 8)} dots)`,
        gap: `${gapMm.toFixed(1)} mm`,
        dir: `${direction} (${direction === 0 ? 'Inverted' : 'Normal'})`,
        objects: parts.length > 0 ? parts.join(' • ') : `${parsed.commands.length} Commands`
      });

      const builder = new ESCPOSBuilder({ protocol: 'tspl' });
      builder.compileRawTSPL(parsed.rawTSPL || xpmlValue);

      setCompiledBytes(builder.getBytes());
      setCompiledAnnotations(builder.getAnnotations());
    } catch (err) {
      setPreviewError((err as Error).message);
    }
  }, [xpmlValue]);

  useEffect(() => {
    // Recompiling on every relevant input change (rather than only in event
    // handlers) mirrors the legacy app's live-preview behavior exactly.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (activeStudioTab === 'xml') compileXml();
  }, [activeStudioTab, compileXml]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (activeStudioTab === 'xpml') compileXpml();
  }, [activeStudioTab, compileXpml]);

  // ── Dispatcher ──
  const dispatchBytesToActivePath = useCallback(
    async (bytes: Uint8Array, onProgress?: (p: number) => void) => {
      if (currentPath === 'A') {
        if (!bleCharacteristicRef.current) throw new Error('Printer is not connected. Click "Scan for Bluetooth Printer" first.');
        await conn.sendViaBluetooth(bleCharacteristicRef.current, bytes, bleWriteMode, { chunkSize, chunkDelay, onProgress });
      } else if (currentPath === 'B') {
        if (!webSerialPortRef.current) throw new Error('Web Serial port is not open. Click "Connect Web Serial (USB/COM)" first.');
        await conn.sendViaWebSerial(webSerialPortRef.current, bytes, onProgress);
      } else if (currentPath === 'C') {
        if (!webUsbConnRef.current) throw new Error('WebUSB device is not opened. Click "Connect Direct WebUSB" first.');
        await conn.sendViaWebUSB(webUsbConnRef.current, bytes, onProgress);
      } else if (currentPath === 'D') {
        if (!selectedPort) throw new Error('Please select a COM port for Bridge printing.');
        await conn.sendViaSerialBridge(selectedPort, selectedBaudRate, bytes);
        if (onProgress) onProgress(100);
      }
    },
    [currentPath, bleWriteMode, chunkSize, chunkDelay, selectedPort, selectedBaudRate]
  );

  // ── Samples & files ──
  const loadSample = useCallback(
    async (name: string) => {
      const path = SAMPLE_XML_MAP[name];
      if (!path) return;
      try {
        const res = await fetch(path);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const xml = await res.text();
        setXmlValue(xml);
        log(`Loaded XML template: ${name}`, 'info');
      } catch (err) {
        log(`Error loading sample ${name}: ${(err as Error).message}`, 'error');
      }
    },
    [log]
  );

  const loadXpmlSample = useCallback(
    async (name: string) => {
      const path = SAMPLE_XPML_MAP[name];
      if (!path) return;
      try {
        const res = await fetch(path);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const xpml = await res.text();
        setXpmlValue(xpml);
        log(`Loaded XPML template: ${name}`, 'info');
      } catch (err) {
        log(`Error loading XPML sample ${name}: ${(err as Error).message}`, 'error');
      }
    },
    [log]
  );

  function readUploadedFile(file: File) {
    const reader = new FileReader();
    reader.onload = (e) => {
      const content = String(e.target?.result || '');
      setXmlValue(content);
      log(`Loaded file: ${file.name} (${content.length} chars)`, 'success');
    };
    reader.onerror = () => log(`Failed to read file: ${file.name}`, 'error');
    reader.readAsText(file);
  }

  function readUploadedXpmlFile(file: File) {
    const reader = new FileReader();
    reader.onload = (e) => {
      const content = String(e.target?.result || '');
      setXpmlValue(content);
      log(`Loaded XPML file: ${file.name} (${content.length} chars)`, 'success');
    };
    reader.onerror = () => log(`Failed to read XPML file: ${file.name}`, 'error');
    reader.readAsText(file);
  }

  function handleFileUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (file) readUploadedFile(file);
    e.target.value = '';
  }
  function handleXpmlFileUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (file) readUploadedXpmlFile(file);
    e.target.value = '';
  }

  function onDropzoneDrop(e: DragEvent<HTMLDivElement>, isXpml: boolean) {
    e.preventDefault();
    e.stopPropagation();
    if (isXpml) setXpmlDragOver(false);
    else setXmlDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      if (isXpml) readUploadedXpmlFile(file);
      else readUploadedFile(file);
    }
  }

  // ── Label preset / dimensions ──
  function onLabelPresetChanged(preset: string) {
    setLabelPreset(preset);
    if (preset === '50x50') {
      setLabelWidthMm(50);
      setLabelHeightMm(50);
      setMediaType('gap');
    } else if (preset === '50x30') {
      setLabelWidthMm(50);
      setLabelHeightMm(30);
      setMediaType('gap');
    } else if (preset === '40x30') {
      setLabelWidthMm(40);
      setLabelHeightMm(30);
      setMediaType('gap');
    } else if (preset === '76x50') {
      setLabelWidthMm(76);
      setLabelHeightMm(50);
      setMediaType('gap');
    } else if (preset === '80x0') {
      setLabelWidthMm(80);
      setLabelHeightMm(0);
      setMediaType('continuous');
    } else if (preset === '58x0') {
      setLabelWidthMm(58);
      setLabelHeightMm(0);
      setMediaType('continuous');
    }
  }

  function onCustomDimensionsChanged(width: number, height: number) {
    setLabelWidthMm(width || 50);
    setLabelHeightMm(height || 50);
    setLabelPreset('custom');
  }

  // ── Path A: Web Bluetooth ──
  async function scanBluetoothPrinter() {
    if (!conn.isWebBluetoothSupported()) {
      log('Web Bluetooth is not supported in this browser. Please use Chrome/Edge on localhost or HTTPS.', 'error');
      alert('Web Bluetooth is not available in your current browser. Please open in Google Chrome or Microsoft Edge.');
      return;
    }
    log('Opening Bluetooth device scan dialog with full printer service list...', 'info');
    try {
      const device = await conn.requestBluetoothDevice(customServiceUuid);
      bleDeviceRef.current = device;
      log(`Selected Bluetooth device: "${device.name || 'Unnamed Device'}" (ID: ${device.id})`, 'success');
      device.addEventListener('gattserverdisconnected', onBluetoothDisconnected);
      await connectBluetoothDevice(device);
    } catch (err) {
      const error = err as Error & { name?: string };
      if (error.name === 'NotFoundError') log('Bluetooth scan cancelled by user.', 'info');
      else log(`Bluetooth scan error: ${error.message}`, 'error');
    }
  }

  async function connectBluetoothDevice(device: BluetoothDevice) {
    setConnectionStatus({ label: 'Connecting BLE...', state: 'connecting' });
    try {
      log(`Connecting to GATT server on "${device.name || 'Printer'}"...`, 'info');
      const server = await device.gatt!.connect();
      bleServerRef.current = server;
      log('GATT Server connected successfully!', 'success');

      log('Discovering primary GATT services...', 'info');
      const { services, options, recommended } = await conn.discoverGattServices(server);
      bleServicesRef.current = services;
      setBleServiceOptions(options);
      log(`Discovered ${services.length} GATT service(s).`, 'info');

      const activeService = recommended || services[0];
      if (activeService) {
        await selectBleService(activeService);
      }

      setConnectionStatus({ label: `BLE: ${device.name || 'Connected'}`, state: 'connected' });
      setBleConnected(true);
      setBleDeviceName(device.name || 'Unknown BLE Printer');

      if (conn.isTsplOnlyPrinterName(device.name)) {
        log('🏷 Auto-detected OFFNOVA / 4BARCODE 2043PB label printer! Switching to TSPL protocol.', 'success');
        setProtocol('tspl');
        setChunkSize(100);
        setChunkDelay(30);
        log('Protocol set to TSPL. Label template will now generate TSPL commands instead of ESC/POS.', 'info');
      }
    } catch (err) {
      setConnectionStatus({ label: 'BLE: Disconnected', state: 'idle' });
      log(`GATT Connection Failed: ${(err as Error).message}`, 'error');
    }
  }

  async function selectBleService(service: BluetoothRemoteGATTService) {
    setSelectedBleServiceUuid(service.uuid);
    setBleActiveServiceLabel(service.uuid.slice(0, 8) + '...');
    log(`Inspecting characteristics for service ${service.uuid}...`, 'info');
    try {
      const { characteristics, options, recommended } = await conn.discoverCharacteristics(service);
      bleCharsRef.current = characteristics;
      setBleCharOptions(options);
      log(`Discovered ${characteristics.length} characteristic(s).`, 'info');

      const chosen = recommended || characteristics[0] || null;
      bleCharacteristicRef.current = chosen;
      if (chosen) {
        setSelectedBleCharUuid(chosen.uuid);
        const props = chosen.properties;
        const propStr = `${props.write ? 'write ' : ''}${props.writeWithoutResponse ? 'writeWithoutResponse' : ''}`.trim();
        setBleActiveCharLabel(chosen.uuid.slice(0, 8) + '...');
        setBleActivePropsLabel(propStr || 'read-only');
        log(`Active write characteristic selected: ${chosen.uuid} [${propStr}]`, 'success');
      }
    } catch (err) {
      log(`Error fetching characteristics: ${(err as Error).message}`, 'error');
    }
  }

  async function onBleServiceChanged(uuid: string) {
    setSelectedBleServiceUuid(uuid);
    if (!bleServerRef.current) return;
    try {
      const service = await bleServerRef.current.getPrimaryService(uuid);
      await selectBleService(service);
    } catch (err) {
      log(`Could not switch service: ${(err as Error).message}`, 'error');
    }
  }

  function onBleCharChanged(uuid: string) {
    setSelectedBleCharUuid(uuid);
    const found = bleCharsRef.current.find((c) => c.uuid.toLowerCase() === uuid.toLowerCase());
    if (found) {
      bleCharacteristicRef.current = found;
      const props = found.properties;
      const propStr = `${props.write ? 'write ' : ''}${props.writeWithoutResponse ? 'writeWithoutResponse' : ''}`.trim();
      setBleActiveCharLabel(found.uuid.slice(0, 8) + '...');
      setBleActivePropsLabel(propStr);
      log(`Selected characteristic: ${found.uuid} [${propStr}]`, 'info');
    }
  }

  function disconnectBluetooth() {
    if (bleDeviceRef.current?.gatt?.connected) {
      bleDeviceRef.current.gatt.disconnect();
      log('Bluetooth device disconnected manually.', 'info');
    }
  }

  function onBluetoothDisconnected() {
    log('Bluetooth device disconnected.', 'warn');
    setConnectionStatus({ label: 'Printer: Disconnected', state: 'idle' });
    setBleConnected(false);
    bleServerRef.current = null;
    bleCharacteristicRef.current = null;
  }

  // ── Path B: Direct Web Serial ──
  async function connectWebSerialHandler() {
    if (!conn.isWebSerialSupported()) {
      alert('Web Serial API is not supported in this browser. Use Google Chrome or MS Edge.');
      return;
    }
    try {
      log('Opening Web Serial Port Chooser (Select USB printer or Bluetooth COM port)...', 'info');
      const port = await conn.connectWebSerial(webSerialBaud);
      webSerialPortRef.current = port;
      setWebSerialConnected(true);
      setConnectionStatus({ label: `Serial: Connected (${webSerialBaud} baud)`, state: 'connected' });
      log(`Web Serial Connected successfully @ ${webSerialBaud} baud!`, 'success');
    } catch (err) {
      const error = err as Error & { name?: string };
      if (error.name === 'NotFoundError') log('Web Serial port selection cancelled.', 'info');
      else log(`Web Serial Connection Error: ${error.message}`, 'error');
    }
  }

  async function disconnectWebSerialHandler() {
    if (webSerialPortRef.current) {
      try {
        await conn.disconnectWebSerial(webSerialPortRef.current);
        log('Web Serial port closed.', 'info');
      } catch (e) {
        log(`Error closing port: ${(e as Error).message}`, 'warn');
      }
      webSerialPortRef.current = null;
      setWebSerialConnected(false);
      setConnectionStatus({ label: 'Printer: Disconnected', state: 'idle' });
    }
  }

  // ── Path C: Direct WebUSB ──
  async function connectWebUSBHandler() {
    if (!conn.isWebUSBSupported()) {
      alert('WebUSB API is not supported in this browser. Use Google Chrome or MS Edge.');
      return;
    }
    try {
      log('Opening WebUSB device picker...', 'info');
      const connection = await conn.connectWebUSB();
      webUsbConnRef.current = connection;
      setWebUsbConnected(true);
      setWebUsbName(connection.device.productName || `USB Device (${connection.device.vendorId}:${connection.device.productId})`);
      setConnectionStatus({ label: `USB: ${connection.device.productName || 'Connected'}`, state: 'connected' });
      log(`WebUSB Connected to "${connection.device.productName || 'Printer'}" (Endpoint: ${connection.endpointNumber})`, 'success');
    } catch (err) {
      const error = err as Error & { name?: string };
      if (error.name === 'NotFoundError') log('WebUSB device selection cancelled.', 'info');
      else log(`WebUSB Error: ${error.message}`, 'error');
    }
  }

  async function disconnectWebUSBHandler() {
    if (webUsbConnRef.current) {
      try {
        await conn.disconnectWebUSB(webUsbConnRef.current.device);
      } catch {
        // ignore
      }
      webUsbConnRef.current = null;
      setWebUsbConnected(false);
      setConnectionStatus({ label: 'Printer: Disconnected', state: 'idle' });
    }
  }

  // ── Path D: Serial bridge ──
  async function fetchSerialPortsHandler() {
    try {
      const ports = await conn.fetchSerialPorts();
      setAvailablePorts(ports);
      if (ports.length > 0) {
        setSelectedPort(ports[0].path);
        log(`Bridge found ${ports.length} COM port(s): ${ports.map((p) => p.path).join(', ')}`, 'info');
      }
    } catch {
      setAvailablePorts([]);
    }
  }

  async function checkBridgeStatusHandler() {
    const status = await conn.checkBridgeStatus();
    setBridgeAvailable(status.available);
    if (status.available) {
      setBridgeStatusLabel('Bridge: Online');
      setBridgeStatusState('connected');
      log(`Connected to Local Bridge Server (Platform: ${status.platform}, Node: ${status.nodeVersion})`, 'success');
    } else {
      setBridgeStatusLabel('Bridge: Offline');
      setBridgeStatusState('idle');
      log('Local bridge server is offline. (Use Path A, B, or C for direct in-browser printing).', 'info');
    }
    return status;
  }

  async function testSerialBridgeHandler() {
    const status = await checkBridgeStatusHandler();
    if (status.available) await fetchSerialPortsHandler();
  }

  function switchPath(path: PathId) {
    setCurrentPath(path);
    log(
      `Switched to Path ${path}: ${path === 'A' ? 'Direct Web Bluetooth (BLE)' : path === 'B' ? 'Direct Web Serial (USB / COM)' : path === 'C' ? 'Direct WebUSB' : 'Local Serial Bridge (Node.js)'}`,
      'info'
    );
    if (path === 'D' && availablePorts.length === 0) {
      fetchSerialPortsHandler();
    }
  }

  // ── Diagnostics ──
  async function runQuickTest(testType: string) {
    log(`--- Running Diagnostic Test: [${testType.toUpperCase()}] ---`, 'info');
    let testBytes: Uint8Array;

    if (testType === 'feed') {
      testBytes = new Uint8Array([0x0a, 0x0a, 0x0a]);
      log('Sending 3 Line Feeds (0x0A 0x0A 0x0A) to test motor movement...', 'info');
    } else if (testType === 'text') {
      const builder = new ESCPOSBuilder();
      builder
        .init()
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
      const builder = new ESCPOSBuilder({ qrMode: 'raster' });
      builder
        .init()
        .setAlign('center')
        .setBold(true)
        .textLine('1-BIT RASTER QR TEST')
        .qrCodeRaster('https://thermal.print.test', { moduleSize: 5, align: 'center' })
        .textLine('Scan to Verify')
        .feed(4);
      testBytes = builder.getBytes();
    } else if (testType === 'tspl') {
      const tsplStr = `SIZE 50 mm, 50 mm\r\nGAP 2 mm, 0 mm\r\nDIRECTION 1\r\nCLS\r\nTEXT 60,30,"3",0,1,1,"TSPL TEST OK"\r\nBAR 20,80,360,2\r\nTEXT 60,100,"2",0,1,1,"4BARCODE 2043PB"\r\nTEXT 60,140,"2",0,1,1,"${new Date().toLocaleTimeString()}"\r\nQRCODE 120,180,M,5,A,0,"TSPL-LABEL-OK"\r\nPRINT 1,1\r\n`;
      testBytes = new TextEncoder().encode(tsplStr);
      log('Sending TSPL Label Commands (SIZE 50 mm, 50 mm / GAP 2 mm / CLS / PRINT 1,1)...', 'info');
    } else if (testType === 'beep') {
      testBytes = new Uint8Array([0x1b, 0x42, 0x02, 0x02]);
      log('Sending Buzzer Command (ESC B 2 2)...', 'info');
    } else {
      testBytes = new Uint8Array([0x1b, 0x64, 0x03, 0x1d, 0x56, 0x00]);
      log('Sending Paper Feed & Cut (GS V 0x00)...', 'info');
    }

    try {
      await dispatchBytesToActivePath(testBytes);
      log(`✔ Test "${testType}" sent successfully! (${testBytes.length} bytes)`, 'success');
    } catch (err) {
      log(`✖ Test "${testType}" failed: ${(err as Error).message}`, 'error');
      alert(`Test failed: ${(err as Error).message}`);
    }
  }

  // ── Print execution ──
  async function executePrintJob() {
    if (isPrinting) {
      log('A print job is already in progress.', 'warn');
      return;
    }
    if (!compiledBytes || compiledBytes.length === 0) {
      log('Print buffer is empty. Please enter or load valid XML.', 'warn');
      return;
    }
    setIsPrinting(true);
    setPrintProgress(0);
    const totalBytes = compiledBytes.length;
    log(`Starting print job: ${totalBytes} bytes via Path ${currentPath} (Protocol: ${protocol})...`, 'info');
    try {
      await dispatchBytesToActivePath(compiledBytes, (p) => setPrintProgress(p));
      log(`✔ Successfully printed ${totalBytes} bytes!`, 'success');
    } catch (err) {
      log(`✖ Print Job Failed: ${(err as Error).message}`, 'error');
      alert(`Print Failed: ${(err as Error).message}`);
    } finally {
      setIsPrinting(false);
      setTimeout(() => setPrintProgress(null), 1200);
    }
  }

  async function executeXpmlPrintJob() {
    if (isPrinting) {
      log('A print job is already in progress.', 'warn');
      return;
    }
    if (!compiledBytes || compiledBytes.length === 0) {
      log('XPML print buffer is empty. Please enter or load valid XPML script.', 'warn');
      return;
    }
    setIsPrinting(true);
    setXpmlPrintProgress(0);
    const totalBytes = compiledBytes.length;
    log(`Starting XPML Direct Print: ${totalBytes} bytes (${labelWidthMm}x${labelHeightMm}mm) via Path ${currentPath}...`, 'info');
    try {
      await dispatchBytesToActivePath(compiledBytes, (p) => setXpmlPrintProgress(p));
      log(`✔ Successfully printed XPML label (${totalBytes} bytes)!`, 'success');
    } catch (err) {
      log(`✖ XPML Print Failed: ${(err as Error).message}`, 'error');
      alert(`XPML Print Failed: ${(err as Error).message}`);
    } finally {
      setIsPrinting(false);
      setTimeout(() => setXpmlPrintProgress(null), 1200);
    }
  }

  async function sendCustomHex() {
    const cleanHex = rawHexInput.replace(/[^0-9a-fA-F]/g, '');
    if (!cleanHex) return;
    if (cleanHex.length % 2 !== 0) {
      log('Invalid hex length: must be even number of hex characters.', 'error');
      return;
    }
    const bytes = new Uint8Array((cleanHex.match(/.{1,2}/g) || []).map((b) => parseInt(b, 16)));
    log(`Sending raw custom hex: [${cleanHex}] (${bytes.length} bytes)...`, 'info');
    try {
      await dispatchBytesToActivePath(bytes);
      log('Custom hex command sent successfully!', 'success');
    } catch (err) {
      log(`Failed to send custom hex: ${(err as Error).message}`, 'error');
    }
  }

  function clearLogs() {
    setLogs([]);
  }

  // ── Init ──
  useEffect(() => {
    log('Thermal Print Studio Initialized', 'info');
    if (conn.isWebBluetoothSupported()) log('Web Bluetooth API is available (Ready for BLE).', 'success');
    else log('Web Bluetooth is not supported in this browser.', 'warn');
    if (conn.isWebSerialSupported()) log('Web Serial API is available (Ready for direct USB/COM).', 'success');
    if (conn.isWebUSBSupported()) log('WebUSB API is available (Ready for direct USB).', 'success');

    (async () => {
      const status = await checkBridgeStatusHandler();
      if (status.available) await fetchSerialPortsHandler();
    })();

    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadSample('label50x50');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Derived presentation ──
  const paperClassName = [
    styles['thermal-receipt'],
    mediaType === 'gap' || mediaType === 'blackmark' ? styles['label-mode'] : '',
    mediaType === 'continuous' && paperWidth === 32 ? styles['width-58'] : ''
  ]
    .filter(Boolean)
    .join(' ');

  const paperStyle: Record<string, string> =
    mediaType === 'gap' || mediaType === 'blackmark'
      ? {
          width: `${Math.max(220, Math.min(360, (labelWidthMm || 50) * 5.6))}px`,
          minHeight: labelHeightMm > 0 ? `${Math.max(200, Math.min(500, labelHeightMm * 5.6))}px` : 'auto'
        }
      : { width: paperWidth === 32 ? '240px' : '320px', minHeight: 'auto' };

  const isXpmlPreview = Boolean(parsedAst?.isXPML) || activeStudioTab === 'xpml';
  const totalChunks = Math.ceil(compiledBytes.length / chunkSize) || 0;

  return (
    <div className={styles.page}>
      <header className={styles['app-header']}>
        <div className={styles['brand-section']}>
          <div className={styles['brand-logo']}>
            <svg viewBox="0 0 24 24">
              <path d="M19 8H5c-1.66 0-3 1.34-3 3v6h4v4h12v-4h4v-6c0-1.66-1.34-3-3-3zm-3 11H8v-5h8v5zm3-7c-.55 0-1-.45-1-1s.45-1 1-1 1 .45 1 1-.45 1-1 1zm-1-9H6v4h12V3z" />
            </svg>
          </div>
          <div className={styles['brand-text']}>
            <h1>Thermal Print Studio</h1>
            <p>Scanlife / Xprinter XP-Q600 (3-inch USB + Bluetooth ESC/POS)</p>
          </div>
        </div>

        <div className={styles['header-status-pills']}>
          <div className={`${styles['status-pill']} ${bridgeStatusState === 'connected' ? styles.connected : ''}`}>
            <span className={styles['status-dot']} />
            <span>{bridgeStatusLabel}</span>
          </div>
          <div className={`${styles['status-pill']} ${connectionStatus.state === 'connected' ? styles.connected : connectionStatus.state === 'connecting' ? styles.connecting : ''}`}>
            <span className={styles['status-dot']} />
            <span>{connectionStatus.label}</span>
          </div>
        </div>
      </header>

      <main className={styles['dashboard-grid']}>
        {/* Column 1: Connection & Settings */}
        <section className={styles['card-panel']}>
          <div className={styles['panel-header']}>
            <h2>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M6.5 6.5l11 11L12 23V1l5.5 5.5-11 11" />
              </svg>
              Printer Connection
            </h2>
          </div>

          <div className={`${styles['tab-switcher']} ${styles['four-tabs']}`}>
            {(['A', 'B', 'C', 'D'] as PathId[]).map((p) => (
              <button
                key={p}
                className={`${styles['tab-btn']} ${currentPath === p ? styles.active : ''}`}
                onClick={() => switchPath(p)}
                title={p === 'A' ? 'Direct Web Bluetooth BLE' : p === 'B' ? 'Direct Web Serial (USB & Bluetooth COM)' : p === 'C' ? 'Direct WebUSB' : 'Local Node.js Serial Bridge'}
              >
                {p === 'A' ? '⚡ BLE' : p === 'B' ? '🔌 Web Serial' : p === 'C' ? '🖧 WebUSB' : '🌉 Bridge'}
              </button>
            ))}
          </div>

          {currentPath === 'A' && (
            <div>
              <div className={styles['form-group']}>
                <button className={`${styles.btn} ${styles['btn-primary']}`} onClick={scanBluetoothPrinter}>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <circle cx="11" cy="11" r="8"></circle>
                    <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
                  </svg>
                  Scan for Bluetooth Printer
                </button>
              </div>

              <div className={styles['form-group']}>
                <label htmlFor="bleServiceSelect">Target GATT Service</label>
                <select id="bleServiceSelect" className={styles['form-select']} value={selectedBleServiceUuid} onChange={(e) => onBleServiceChanged(e.target.value)}>
                  {bleServiceOptions.length === 0 && <option value="">⚡ Auto-Detect Primary Service</option>}
                  {bleServiceOptions.map((opt) => (
                    <option key={opt.uuid} value={opt.uuid}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className={styles['form-group']} style={{ display: 'none' }}>
                <label htmlFor="customServiceInput">Custom Service UUID</label>
                <input
                  id="customServiceInput"
                  type="text"
                  className={styles['form-input']}
                  placeholder="e.g. 0000ff00-0000-1000-8000-00805f9b34fb"
                  value={customServiceUuid}
                  onChange={(e) => setCustomServiceUuid(e.target.value)}
                />
              </div>

              <div className={styles['form-group']}>
                <label htmlFor="bleCharSelect">Write Characteristic</label>
                <select id="bleCharSelect" className={styles['form-select']} value={selectedBleCharUuid} onChange={(e) => onBleCharChanged(e.target.value)}>
                  {bleCharOptions.length === 0 && <option value="">⚡ Auto-Detect Writable Characteristic</option>}
                  {bleCharOptions.map((opt) => (
                    <option key={opt.uuid} value={opt.uuid}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className={styles['form-group']}>
                <label htmlFor="bleWriteModeSelect">BLE Write Mode</label>
                <select id="bleWriteModeSelect" className={styles['form-select']} value={bleWriteMode} onChange={(e) => setBleWriteMode(e.target.value as conn.BleWriteMode)}>
                  <option value="auto">⚡ Auto-Select (Adaptive)</option>
                  <option value="withResponse">With Response (writeValue / Handshake)</option>
                  <option value="withoutResponse">Without Response (writeValueWithoutResponse - Fast)</option>
                </select>
              </div>

              {bleConnected && (
                <div className={styles['device-info-box']}>
                  <div className={styles['info-row']}>
                    <span className={styles['info-label']}>Device:</span>
                    <span className={styles['info-val']}>{bleDeviceName}</span>
                  </div>
                  <div className={styles['info-row']}>
                    <span className={styles['info-label']}>Service:</span>
                    <span className={styles['info-val']}>{bleActiveServiceLabel}</span>
                  </div>
                  <div className={styles['info-row']}>
                    <span className={styles['info-label']}>Characteristic:</span>
                    <span className={styles['info-val']}>{bleActiveCharLabel}</span>
                  </div>
                  <div className={styles['info-row']}>
                    <span className={styles['info-label']}>Write Props:</span>
                    <span className={styles['info-val']}>{bleActivePropsLabel}</span>
                  </div>
                  <button className={`${styles.btn} ${styles['btn-danger']}`} style={{ marginTop: 10, padding: '6px 10px' }} onClick={disconnectBluetooth}>
                    Disconnect Printer
                  </button>
                </div>
              )}
            </div>
          )}

          {currentPath === 'B' && (
            <div>
              <div className={styles['form-group']}>
                <button className={`${styles.btn} ${styles['btn-primary']}`} onClick={connectWebSerialHandler}>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <rect x="2" y="2" width="20" height="8" rx="2" ry="2"></rect>
                    <rect x="2" y="14" width="20" height="8" rx="2" ry="2"></rect>
                  </svg>
                  Connect Web Serial (USB / COM)
                </button>
              </div>

              <div className={styles['form-group']}>
                <label htmlFor="webSerialBaudSelect">Serial Baud Rate</label>
                <select id="webSerialBaudSelect" className={styles['form-select']} value={webSerialBaud} onChange={(e) => setWebSerialBaud(parseInt(e.target.value, 10))}>
                  <option value={9600}>9600 bps (Standard XP-Q600 Default)</option>
                  <option value={19200}>19200 bps</option>
                  <option value={38400}>38400 bps (POS standard)</option>
                  <option value={57600}>57600 bps</option>
                  <option value={115200}>115200 bps (High-Speed USB/BT)</option>
                </select>
              </div>

              {webSerialConnected && (
                <div className={styles['device-info-box']}>
                  <div className={styles['info-row']}>
                    <span className={styles['info-label']}>Status:</span>
                    <span className={styles['info-val']} style={{ color: 'var(--accent-emerald)' }}>
                      Connected
                    </span>
                  </div>
                  <button className={`${styles.btn} ${styles['btn-danger']}`} style={{ marginTop: 10, padding: '6px 10px' }} onClick={disconnectWebSerialHandler}>
                    Close Serial Port
                  </button>
                </div>
              )}
            </div>
          )}

          {currentPath === 'C' && (
            <div>
              <div className={styles['form-group']}>
                <button className={`${styles.btn} ${styles['btn-primary']}`} onClick={connectWebUSBHandler}>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <circle cx="12" cy="12" r="10"></circle>
                    <line x1="12" y1="8" x2="12" y2="12"></line>
                    <line x1="12" y1="16" x2="12.01" y2="16"></line>
                  </svg>
                  Connect Direct WebUSB
                </button>
              </div>

              {webUsbConnected && (
                <div className={styles['device-info-box']}>
                  <div className={styles['info-row']}>
                    <span className={styles['info-label']}>USB Device:</span>
                    <span className={styles['info-val']}>{webUsbName}</span>
                  </div>
                  <button className={`${styles.btn} ${styles['btn-danger']}`} style={{ marginTop: 10, padding: '6px 10px' }} onClick={disconnectWebUSBHandler}>
                    Disconnect USB
                  </button>
                </div>
              )}
            </div>
          )}

          {currentPath === 'D' && (
            <div>
              <div className={styles['form-group']}>
                <label htmlFor="serialPortSelect">Serial / COM Port</label>
                <div className={styles['select-row']}>
                  <select id="serialPortSelect" className={styles['form-select']} value={selectedPort} onChange={(e) => setSelectedPort(e.target.value)}>
                    {availablePorts.length === 0 && <option value="">{bridgeAvailable ? 'No COM ports found.' : 'Bridge offline.'}</option>}
                    {availablePorts.map((p) => (
                      <option key={p.path} value={p.path}>
                        {p.path} - {p.friendlyName || p.manufacturer || 'Serial Port'}
                      </option>
                    ))}
                  </select>
                  <button className={styles['btn-icon']} title="Refresh available COM ports" onClick={fetchSerialPortsHandler}>
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M21.5 2v6h-6M21.34 15.57a10 10 0 1 1-.57-8.38l5.67-5.67" />
                    </svg>
                  </button>
                </div>
              </div>

              <div className={styles['form-group']}>
                <label htmlFor="serialBaudSelect">Baud Rate</label>
                <select id="serialBaudSelect" className={styles['form-select']} value={selectedBaudRate} onChange={(e) => setSelectedBaudRate(parseInt(e.target.value, 10))}>
                  <option value={9600}>9600 bps (Standard XP-Q600 default)</option>
                  <option value={19200}>19200 bps</option>
                  <option value={38400}>38400 bps</option>
                  <option value={57600}>57600 bps</option>
                  <option value={115200}>115200 bps (High Speed USB/BT)</option>
                </select>
              </div>

              <button className={`${styles.btn} ${styles['btn-secondary']}`} style={{ marginBottom: 12 }} onClick={testSerialBridgeHandler}>
                ⚡ Ping Bridge &amp; Test Connection
              </button>
            </div>
          )}

          <hr style={{ border: 0, borderTop: '1px solid var(--border-color)', margin: '14px 0' }} />

          <div className={styles['panel-header']} style={{ marginBottom: 6 }}>
            <h2>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"></polygon>
              </svg>
              1-Click Diagnostic Tests
            </h2>
          </div>

          <p style={{ fontSize: '0.72rem', color: 'var(--text-dim)', marginBottom: 6 }}>Use these quick buttons to test if the printer motor, text, and QR engines respond:</p>

          <div className={styles['test-bench-grid']}>
            <button className={styles['btn-test']} onClick={() => runQuickTest('feed')} title="Send 3 Line Feeds (0x0A 0x0A 0x0A)">
              📄 Feed 3 Lines
            </button>
            <button className={styles['btn-test']} onClick={() => runQuickTest('text')} title="Send Simple Text Test Line">
              🔤 Print Test Text
            </button>
            <button className={styles['btn-test']} onClick={() => runQuickTest('qr_raster')} title="Send Universal 1-Bit Raster QR Code">
              🖼 Print Raster QR
            </button>
            <button className={styles['btn-test']} onClick={() => runQuickTest('tspl')} title="Send TSPL Label Test Command">
              🏷 TSPL Label Test
            </button>
            <button className={styles['btn-test']} onClick={() => runQuickTest('beep')} title="Send Buzzer/Beep Command (ESC B 2 2)">
              🔊 Buzzer / Beep
            </button>
            <button className={styles['btn-test']} onClick={() => runQuickTest('cut')} title="Send Form Feed / Cut Command">
              ✂ Form Feed / Cut
            </button>
          </div>

          <hr style={{ border: 0, borderTop: '1px solid var(--border-color)', margin: '14px 0' }} />

          <div className={styles['panel-header']} style={{ marginBottom: 10 }}>
            <h2>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <circle cx="12" cy="12" r="3"></circle>
                <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"></path>
              </svg>
              Print Settings
            </h2>
          </div>

          <div className={styles['form-group']}>
            <label htmlFor="printerProtocolSelect">Command Protocol</label>
            <select id="printerProtocolSelect" className={styles['form-select']} value={protocol} onChange={(e) => setProtocol(e.target.value as 'escpos' | 'tspl')}>
              <option value="escpos">ESC/POS (Standard Receipt &amp; Label Printers)</option>
              <option value="tspl">TSPL (Barcode / Dedicated Label Printers)</option>
            </select>
          </div>

          <div className={styles['form-group']}>
            <label htmlFor="qrModeSelect">QR Code Engine</label>
            <select id="qrModeSelect" className={styles['form-select']} value={qrMode} onChange={(e) => setQrMode(e.target.value as 'raster' | 'native')}>
              <option value="raster">🖼 Universal Raster Bitmap (GS v 0 - 100% Compatible)</option>
              <option value="native">⚡ Native ESC/POS QR (GS ( k - Epson Standard)</option>
            </select>
          </div>

          <div className={styles['form-group']}>
            <label htmlFor="mediaTypeSelect">Media Type</label>
            <select id="mediaTypeSelect" className={styles['form-select']} value={mediaType} onChange={(e) => setMediaType(e.target.value as 'continuous' | 'gap' | 'blackmark')}>
              <option value="continuous">Receipt (Continuous Paper)</option>
              <option value="gap">Label (Die-cut Gap Media)</option>
              <option value="blackmark">Label (Black-Mark Media)</option>
            </select>
          </div>

          <div className={styles['form-group']}>
            <label htmlFor="labelPresetSelect">Label Size Preset</label>
            <select id="labelPresetSelect" className={styles['form-select']} value={labelPreset} onChange={(e) => onLabelPresetChanged(e.target.value)}>
              <option value="50x50">50mm × 50mm (Square Label - 400×400 dots)</option>
              <option value="50x30">50mm × 30mm (Compact Label)</option>
              <option value="40x30">40mm × 30mm (Small Price Tag)</option>
              <option value="76x50">76mm × 50mm (3&quot; × 2&quot; Shipping Label)</option>
              <option value="80x0">80mm Continuous (Full 3-inch Receipt)</option>
              <option value="58x0">58mm Continuous (2-inch Receipt)</option>
              <option value="custom">⚙ Custom Dimensions (mm)...</option>
            </select>
          </div>

          <div className={styles['form-group']} style={{ display: 'flex', gap: 8 }}>
            <div style={{ flex: 1 }}>
              <label htmlFor="labelWidthInput" style={{ fontSize: '0.7rem' }}>
                Width (mm)
              </label>
              <input
                id="labelWidthInput"
                type="number"
                className={styles['form-input']}
                value={labelWidthMm}
                min={20}
                max={80}
                onChange={(e) => onCustomDimensionsChanged(parseFloat(e.target.value), labelHeightMm)}
              />
            </div>
            <div style={{ flex: 1 }}>
              <label htmlFor="labelHeightInput" style={{ fontSize: '0.7rem' }}>
                Height (mm)
              </label>
              <input
                id="labelHeightInput"
                type="number"
                className={styles['form-input']}
                value={labelHeightMm}
                min={15}
                max={200}
                onChange={(e) => onCustomDimensionsChanged(labelWidthMm, parseFloat(e.target.value))}
              />
            </div>
          </div>

          <div className={styles['form-group']}>
            <label htmlFor="paperWidthSelect">Print Head Width</label>
            <select id="paperWidthSelect" className={styles['form-select']} value={paperWidth} onChange={(e) => setPaperWidth(parseInt(e.target.value, 10))}>
              <option value={48}>3-Inch / 80mm Head (48 Columns - XP-Q600)</option>
              <option value={32}>2-Inch / 58mm Head (32 Columns)</option>
            </select>
          </div>

          <div className={styles['form-group']}>
            <label htmlFor="cutModeSelect">Cut / Feed Action</label>
            <select id="cutModeSelect" className={styles['form-select']} value={cutMode} onChange={(e) => setCutMode(e.target.value)}>
              <option value="none">Form Feed to Gap Only (Label Default)</option>
              <option value="full">Full Cut (GS V 0x00)</option>
              <option value="partial">Partial Cut (GS V 0x01)</option>
            </select>
          </div>

          <div className={styles['form-group']}>
            <label htmlFor="chunkSizeInput">BLE Chunk Size (bytes) / Delay (ms)</label>
            <div className={styles['select-row']}>
              <input
                id="chunkSizeInput"
                type="number"
                className={styles['form-input']}
                value={chunkSize}
                min={16}
                max={128}
                title="BLE MTU payload chunk size"
                onChange={(e) => setChunkSize(parseInt(e.target.value, 10) || 20)}
              />
              <input
                id="chunkDelayInput"
                type="number"
                className={styles['form-input']}
                value={chunkDelay}
                min={5}
                max={200}
                title="Inter-chunk delay in ms"
                onChange={(e) => setChunkDelay(parseInt(e.target.value, 10) || 25)}
              />
            </div>
          </div>
        </section>

        {/* Column 2: XML & XPML Studio Tabs */}
        <section className={`${styles['card-panel']} ${styles['studio-panel']}`}>
          <div className={styles['studio-mode-switcher']}>
            <button className={`${styles['studio-tab-btn']} ${activeStudioTab === 'xml' ? styles.active : ''}`} onClick={() => setActiveStudioTab('xml')}>
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <polyline points="16 18 22 12 16 6"></polyline>
                <polyline points="8 6 2 12 8 18"></polyline>
              </svg>
              XML Templates
              <span className={`${styles['mode-badge']} ${styles.escpos}`}>ESC/POS</span>
            </button>
            <button className={`${styles['studio-tab-btn']} ${styles['xpml-tab']} ${activeStudioTab === 'xpml' ? styles.active : ''}`} onClick={() => setActiveStudioTab('xpml')}>
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"></polygon>
              </svg>
              XPML Label Print
              <span className={`${styles['mode-badge']} ${styles['self-size']}`}>⚡ Self-Sized TSPL</span>
            </button>
          </div>

          {activeStudioTab === 'xml' && (
            <div>
              <div className={styles['editor-toolbar']}>
                <div className={styles['quick-samples']}>
                  <span style={{ fontSize: '0.75rem', color: 'var(--text-dim)', marginRight: 4 }}>Samples:</span>
                  <button className={styles['chip-btn']} style={{ color: 'var(--accent-cyan)', fontWeight: 700, borderColor: 'var(--accent-cyan)' }} onClick={() => loadSample('label50x50')}>
                    🏷 50×50mm Label
                  </button>
                  <button className={styles['chip-btn']} onClick={() => loadSample('receipt')}>
                    ☘ Sales Receipt
                  </button>
                  <button className={styles['chip-btn']} onClick={() => loadSample('shipping')}>
                    📦 Shipping Label
                  </button>
                  <button className={styles['chip-btn']} onClick={() => loadSample('product')}>
                    🏷 Price Tag
                  </button>
                  <button className={styles['chip-btn']} onClick={() => loadSample('generic')}>
                    📄 Generic XML
                  </button>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <label style={{ fontSize: '0.75rem', color: 'var(--text-muted)', cursor: 'pointer' }}>
                    <input type="checkbox" checked={genericMode} onChange={(e) => setGenericMode(e.target.checked)} /> Generic Text Extractor
                  </label>
                </div>
              </div>

              <div
                className={`${styles.dropzone} ${xmlDragOver ? styles.dragover : ''}`}
                onClick={() => document.getElementById('xmlFileInput')?.click()}
                onDragOver={(e) => {
                  e.preventDefault();
                  setXmlDragOver(true);
                }}
                onDragLeave={() => setXmlDragOver(false)}
                onDrop={(e) => onDropzoneDrop(e, false)}
              >
                <input type="file" id="xmlFileInput" accept=".xml,text/xml" style={{ display: 'none' }} onChange={handleFileUpload} />
                <p>
                  Drop <span>.xml</span> file here or <span>browse</span>
                </p>
              </div>

              <div className={styles['editor-container']}>
                <textarea
                  className={styles['xml-textarea']}
                  spellCheck={false}
                  placeholder="Paste or edit XML code here..."
                  value={xmlValue}
                  onChange={(e) => setXmlValue(e.target.value)}
                />
              </div>

              <div className={styles['editor-footer']}>
                <button className={`${styles.btn} ${styles['btn-emerald']} ${styles['print-cta-btn']}`} onClick={executePrintJob} disabled={isPrinting}>
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <polyline points="6 9 6 2 18 2 18 9"></polyline>
                    <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"></path>
                    <rect x="6" y="14" width="12" height="8"></rect>
                  </svg>
                  PRINT XML DOCUMENT (ESC/POS)
                </button>

                {printProgress !== null && (
                  <div className={styles['progress-bar-container']}>
                    <div className={styles['progress-bar-fill']} style={{ width: `${printProgress}%` }} />
                  </div>
                )}
              </div>
            </div>
          )}

          {activeStudioTab === 'xpml' && (
            <div>
              <div className={styles['xpml-spec-bar']}>
                <div className={styles['spec-item']} title="Extracted from SIZE directive">
                  <span className={styles['spec-icon']}>📏</span>
                  <span className={styles['spec-label']}>Size:</span>
                  <strong>{xpmlSpec.size}</strong>
                  <span className={styles['spec-dots']}>{xpmlSpec.dots}</span>
                </div>
                <div className={styles['spec-item']} title="Extracted from GAP directive">
                  <span className={styles['spec-icon']}>📐</span>
                  <span className={styles['spec-label']}>Gap:</span>
                  <strong>{xpmlSpec.gap}</strong>
                </div>
                <div className={styles['spec-item']} title="Extracted from DIRECTION directive">
                  <span className={styles['spec-icon']}>🧭</span>
                  <span className={styles['spec-label']}>Direction:</span>
                  <strong>{xpmlSpec.dir}</strong>
                </div>
                <div className={styles['spec-item']} title="Detected TSPL objects">
                  <span className={styles['spec-icon']}>🧩</span>
                  <span>{xpmlSpec.objects}</span>
                </div>
              </div>

              <div className={styles['xpml-info-banner']}>
                <div className={styles['info-icon']}>⚡</div>
                <div>
                  <strong>Self-Sizing Script Active:</strong> Label dimensions, gap, and coordinate layout are embedded directly in the XPML script. Sizing settings are automatically synchronized.
                </div>
              </div>

              <div className={styles['editor-toolbar']}>
                <div className={styles['quick-samples']}>
                  <span style={{ fontSize: '0.75rem', color: 'var(--accent-amber)', fontWeight: 700, marginRight: 4 }}>XPML Templates:</span>
                  <button className={`${styles['chip-btn']} ${styles['chip-amber']}`} onClick={() => loadXpmlSample('vcard76x50')}>
                    👤 Jane Doe vCard (76×50mm)
                  </button>
                  <button className={`${styles['chip-btn']} ${styles['chip-amber']}`} onClick={() => loadXpmlSample('eventPass')}>
                    🎽 Event Delegate Pass (76×50mm)
                  </button>
                  <button className={`${styles['chip-btn']} ${styles['chip-amber']}`} onClick={() => loadXpmlSample('shipping')}>
                    📦 Logistics &amp; Barcode (76×50mm)
                  </button>
                  <button className={`${styles['chip-btn']} ${styles['chip-amber']}`} onClick={() => loadXpmlSample('badge50x30')}>
                    🏷️ Price &amp; Asset (50×30mm)
                  </button>
                </div>
              </div>

              <div
                className={`${styles.dropzone} ${xpmlDragOver ? styles.dragover : ''}`}
                onClick={() => document.getElementById('xpmlFileInput')?.click()}
                onDragOver={(e) => {
                  e.preventDefault();
                  setXpmlDragOver(true);
                }}
                onDragLeave={() => setXpmlDragOver(false)}
                onDrop={(e) => onDropzoneDrop(e, true)}
              >
                <input type="file" id="xpmlFileInput" accept=".xpml,.xml,.tspl,.prn,.txt,text/*" style={{ display: 'none' }} onChange={handleXpmlFileUpload} />
                <p>
                  Drop <span>.xpml</span> or <span>.tspl</span> file here or <span>browse</span>
                </p>
              </div>

              <div className={styles['editor-container']}>
                <textarea
                  className={styles['xml-textarea']}
                  spellCheck={false}
                  placeholder="Paste or write XPML / TSPL script here..."
                  value={xpmlValue}
                  onChange={(e) => setXpmlValue(e.target.value)}
                />
              </div>

              <div className={styles['editor-footer']}>
                <button className={`${styles.btn} ${styles['btn-amber']} ${styles['print-cta-btn']}`} onClick={executeXpmlPrintJob} disabled={isPrinting}>
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"></polygon>
                  </svg>
                  PRINT XPML LABEL SCRIPT (DIRECT TSPL)
                </button>

                {xpmlPrintProgress !== null && (
                  <div className={styles['progress-bar-container']}>
                    <div className={`${styles['progress-bar-fill']} ${styles['xpml-progress-fill']}`} style={{ width: `${xpmlPrintProgress}%` }} />
                  </div>
                )}
              </div>
            </div>
          )}
        </section>

        {/* Column 3: Live Preview & Hex Inspector */}
        <section className={`${styles['card-panel']} ${styles['preview-panel']}`}>
          <div className={styles['tab-switcher']}>
            <button className={`${styles['tab-btn']} ${activePreviewTab === 'preview' ? styles.active : ''}`} onClick={() => setActivePreviewTab('preview')}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path>
                <circle cx="12" cy="12" r="3"></circle>
              </svg>
              Thermal Preview
            </button>
            <button className={`${styles['tab-btn']} ${activePreviewTab === 'hex' ? styles.active : ''}`} onClick={() => setActivePreviewTab('hex')}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <polyline points="4 17 10 11 4 5"></polyline>
                <line x1="12" y1="19" x2="20" y2="19"></line>
              </svg>
              ESC/POS Inspector
            </button>
          </div>

          {activePreviewTab === 'preview' && (
            <div className={styles['thermal-paper-scroll']}>
              <div className={paperClassName} style={paperStyle}>
                {previewError && (
                  <div style={{ color: '#ef4444', fontFamily: 'sans-serif', fontSize: 11, padding: 10, background: '#fee2e2', borderRadius: 4 }}>
                    <strong>{isXpmlPreview ? 'XPML' : 'XML'} Parsing Error:</strong>
                    <br />
                    {previewError}
                  </div>
                )}
                {!previewError && parsedAst && (isXpmlPreview ? <TsplLabelPreview parsed={parsedAst} styles={styles} /> : <EscPosPreview commands={parsedAst.commands} styles={styles} />)}
              </div>
            </div>
          )}

          {activePreviewTab === 'hex' && (
            <div className={styles['hex-inspector-container']}>
              <div className={styles['inspector-stats']}>
                <div className={styles['stat-pill']}>
                  <div className={styles.num}>{compiledBytes.length}</div>
                  <div className={styles.lbl}>Total Bytes</div>
                </div>
                <div className={styles['stat-pill']}>
                  <div className={styles.num}>{totalChunks}</div>
                  <div className={styles.lbl}>BLE Chunks</div>
                </div>
                <div className={styles['stat-pill']}>
                  <div className={styles.num}>{compiledAnnotations.length}</div>
                  <div className={styles.lbl}>Commands</div>
                </div>
              </div>

              <div className={styles['command-table-wrap']}>
                <table className={styles['command-table']}>
                  <thead>
                    <tr>
                      <th style={{ width: 50 }}>Offset</th>
                      <th style={{ width: 110 }}>Hex</th>
                      <th>ESC/POS Command</th>
                    </tr>
                  </thead>
                  <tbody>
                    {compiledAnnotations.map((ann, i) => (
                      <tr key={i}>
                        <td>0x{ann.offset.toString(16).padStart(3, '0').toUpperCase()}</td>
                        <td className={styles['hex-col']}>
                          {ann.hex.slice(0, 18)}
                          {ann.hex.length > 18 ? '…' : ''}
                        </td>
                        <td className={styles['desc-col']}>{ann.description}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className={styles['raw-tester-box']}>
                <label>Direct Raw Hex Command Test</label>
                <div className={styles['select-row']}>
                  <input className={styles['form-input']} placeholder="e.g. 1B 40 1D 56 00 (Init & Cut)" value={rawHexInput} onChange={(e) => setRawHexInput(e.target.value)} />
                  <button className={`${styles.btn} ${styles['btn-secondary']}`} style={{ width: 100 }} onClick={sendCustomHex}>
                    Send Hex
                  </button>
                </div>
              </div>
            </div>
          )}
        </section>
      </main>

      <footer className={styles['log-console-panel']}>
        <div className={styles['console-header']}>
          <h3>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" style={{ verticalAlign: 'middle', marginRight: 4 }}>
              <polyline points="4 17 10 11 4 5"></polyline>
              <line x1="12" y1="19" x2="20" y2="19"></line>
            </svg>
            Activity &amp; Diagnostics Log
          </h3>
          <div>
            <button className={styles['chip-btn']} onClick={clearLogs}>
              Clear Logs
            </button>
          </div>
        </div>
        <div ref={consoleRef} className={styles['console-output']}>
          {logs.map((entry) => (
            <div key={entry.id} className={`${styles['log-entry']} ${styles[entry.level]}`}>
              <span className={styles['log-time']}>[{entry.time}]</span>
              <span className={styles['log-msg']}>{entry.msg}</span>
            </div>
          ))}
        </div>
      </footer>
    </div>
  );
}

function EscPosPreview({ commands, styles }: { commands: PrintCommand[]; styles: Record<string, string> }) {
  return (
    <>
      {commands.map((cmd, i) => {
        if (cmd.type === 'text') {
          const cls = [styles['preview-text'], styles[cmd.align || 'left'], cmd.bold ? styles.bold : '', cmd.underline ? styles.underline : '', styles[`size-${cmd.size || 'normal'}`]]
            .filter(Boolean)
            .join(' ');
          return (
            <div key={i} className={cls}>
              {cmd.text || ' '}
            </div>
          );
        }
        if (cmd.type === 'row') {
          return (
            <div key={i} className={`${styles['preview-row']} ${cmd.bold ? styles.bold : ''}`}>
              <span>{cmd.left}</span>
              <span>{cmd.right}</span>
            </div>
          );
        }
        if (cmd.type === 'divider') {
          return <div key={i} className={styles['preview-divider']} />;
        }
        if (cmd.type === 'qr') {
          return (
            <div key={i} className={styles['preview-qr-container']}>
              <QrPreviewCanvas content={cmd.content || ''} size={130} className={styles['preview-qr-canvas']} />
              <div style={{ fontSize: 9, color: '#64748b', marginTop: 4 }}>{cmd.content}</div>
            </div>
          );
        }
        if (cmd.type === 'barcode') {
          return (
            <div key={i} className={styles['preview-barcode-container']}>
              <div style={{ fontFamily: "'Libre Barcode 128', monospace", fontSize: 28, letterSpacing: 2, lineHeight: 1 }}>|| | |||| | || |||| | |</div>
              <div style={{ fontSize: 10, fontWeight: 'bold', marginTop: 2 }}>{cmd.content}</div>
            </div>
          );
        }
        if (cmd.type === 'feed') {
          return (
            <div key={i}>
              {Array.from({ length: cmd.lines || 1 }).map((_, f) => (
                <div key={f}>&nbsp;</div>
              ))}
            </div>
          );
        }
        if (cmd.type === 'cut') {
          return <div key={i} className={styles['preview-cut-indicator']} />;
        }
        return null;
      })}
    </>
  );
}

function TsplLabelPreview({ parsed, styles }: { parsed: ParsedAst; styles: Record<string, string> }) {
  const widthMm = parsed.widthMm || 76;
  const heightMm = parsed.heightMm || 50;
  const dotsW = Math.round(widthMm * 8);
  const dotsH = Math.round(heightMm * 8);
  const maxPreviewWidth = 320;
  const scale = Math.min(maxPreviewWidth / dotsW, 0.7);
  const canvasW = Math.round(dotsW * scale);
  const canvasH = Math.round(dotsH * scale);

  const commands = parsed.commands || [];
  const reverseBoxes = commands.filter((c) => c.type === 'reverse');

  return (
    <div className={styles['tspl-label-wrapper']}>
      <div className={styles['label-ruler-header']}>
        <span>
          🏷️ <strong>{widthMm.toFixed(1)} × {heightMm.toFixed(1)} mm</strong> ({dotsW} × {dotsH} dots)
        </span>
        <span>TSPL • Gap: {parsed.gapMm || 2}mm</span>
      </div>
      <div className={styles['tspl-label-canvas']} style={{ width: canvasW, height: canvasH }}>
        {commands.map((cmd, i) => {
          const x = cmd.x || 0;
          const y = cmd.y || 0;

          if (cmd.type === 'reverse') {
            return (
              <div
                key={i}
                className={`${styles['tspl-elem']} ${styles['tspl-reverse']}`}
                style={{ left: Math.round(x * scale), top: Math.round(y * scale), width: Math.round((cmd.width || 0) * scale), height: Math.round((cmd.height || 0) * scale) }}
              />
            );
          }
          if (cmd.type === 'box') {
            return (
              <div
                key={i}
                className={`${styles['tspl-elem']} ${styles['tspl-box']}`}
                style={{
                  left: Math.round(x * scale),
                  top: Math.round(y * scale),
                  width: Math.round((cmd.width || 0) * scale),
                  height: Math.round((cmd.height || 0) * scale),
                  borderWidth: Math.max(1, Math.round((cmd.thickness || 1) * scale))
                }}
              />
            );
          }
          if (cmd.type === 'bar') {
            return (
              <div
                key={i}
                className={`${styles['tspl-elem']} ${styles['tspl-bar']}`}
                style={{ left: Math.round(x * scale), top: Math.round(y * scale), width: Math.max(1, Math.round((cmd.width || 0) * scale)), height: Math.max(1, Math.round((cmd.height || 0) * scale)) }}
              />
            );
          }
          if (cmd.type === 'text') {
            const isOverRev = reverseBoxes.some((r) => x >= (r.x || 0) && x <= (r.x || 0) + (r.width || 0) && y >= (r.y || 0) && y <= (r.y || 0) + (r.height || 0) + 15);
            let baseFontDots = 20;
            if (cmd.font === '1') baseFontDots = 12;
            else if (cmd.font === '2') baseFontDots = 18;
            else if (cmd.font === '3') baseFontDots = 24;
            else if (cmd.font === '4') baseFontDots = 32;
            else if (cmd.font === '5') baseFontDots = 48;
            const fontSizePx = Math.max(8, Math.round(baseFontDots * (cmd.yMul || 1) * scale * 0.95));
            return (
              <div
                key={i}
                className={`${styles['tspl-elem']} ${styles['tspl-text']} ${isOverRev ? styles['on-reverse'] : ''}`}
                style={{ left: Math.round(x * scale), top: Math.round(y * scale), fontSize: fontSizePx, fontWeight: cmd.bold || (cmd.font && cmd.font >= '3') ? 800 : 600 }}
              >
                {cmd.text || ''}
              </div>
            );
          }
          if (cmd.type === 'qr') {
            const cellWidth = Number(cmd.size) || 4;
            const qrDots = Math.max(80, cellWidth * 37);
            const qrSizePx = Math.max(48, Math.round(qrDots * scale));
            return (
              <div key={i} className={`${styles['tspl-elem']} ${styles['tspl-qr-wrap']}`} style={{ left: Math.round(x * scale), top: Math.round(y * scale), width: qrSizePx, height: qrSizePx }}>
                <QrPreviewCanvas content={cmd.content || ''} size={qrSizePx} className={styles['tspl-qr-canvas']} />
              </div>
            );
          }
          if (cmd.type === 'barcode') {
            const bcHeightPx = Math.round((cmd.height || 60) * scale);
            return (
              <div key={i} className={`${styles['tspl-elem']} ${styles['tspl-barcode-wrap']}`} style={{ left: Math.round(x * scale), top: Math.round(y * scale) }}>
                <div className={styles['tspl-barcode-bars']} style={{ fontSize: Math.max(14, bcHeightPx * 0.75) }}>
                  || | |||| | || |||| | |
                </div>
                <div className={styles['tspl-barcode-text']}>{cmd.content}</div>
              </div>
            );
          }
          return null;
        })}
      </div>
    </div>
  );
}
