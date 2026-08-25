/**
 * Shared printer transport layer: Web Bluetooth (BLE), Web Serial, WebUSB,
 * and the Node.js serial bridge (/api/*). Consolidates the three
 * independent copy-pasted Bluetooth implementations that used to live in
 * index.html, custom-print.html, and app.js (qrprinting.html) into one
 * module all pages import.
 */

export interface BleServiceInfo {
  uuid: string;
  name: string;
}

// Known BLE services common across thermal printers (Xprinter, POS-58/80,
// Goojprt, Phomemo, Munbyn, MPT-II, 4BARCODE/OFFNOVA, etc.)
export const KNOWN_BLE_SERVICES: BleServiceInfo[] = [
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

// Short 16-bit UUID representations, added alongside the full 128-bit UUIDs
// when requesting a device (some printers advertise the short form).
export const SHORT_BLE_SERVICE_UUIDS = [0xff00, 0xfee7, 0xfff0, 0xffe0, 0x18f0, 0xfee0, 0xae30, 0xae00, 0xff80, 0xffff, 0x18f1];

// Standard GATT services to exclude from auto-selection (not printer services).
export const EXCLUDED_GATT_SERVICES = [
  '00001800-0000-1000-8000-00805f9b34fb', // Generic Access
  '00001801-0000-1000-8000-00805f9b34fb', // Generic Attribute
  '0000180a-0000-1000-8000-00805f9b34fb' // Device Information
];

export function isWebBluetoothSupported(): boolean {
  return typeof navigator !== 'undefined' && Boolean(navigator.bluetooth);
}

export function isWebSerialSupported(): boolean {
  return typeof navigator !== 'undefined' && Boolean(navigator.serial);
}

export function isWebUSBSupported(): boolean {
  return typeof navigator !== 'undefined' && Boolean(navigator.usb);
}

// ────────────────────────────────────────────────────────────
// PATH A: Web Bluetooth (BLE)
// ────────────────────────────────────────────────────────────

export async function requestBluetoothDevice(customServiceUuid?: string): Promise<BluetoothDevice> {
  if (!navigator.bluetooth) {
    throw new Error('Web Bluetooth is not supported in this browser. Please use Chrome/Edge on localhost or HTTPS.');
  }

  const optionalServices: Array<string | number> = KNOWN_BLE_SERVICES.map((s) => s.uuid);
  SHORT_BLE_SERVICE_UUIDS.forEach((u) => {
    if (!optionalServices.includes(u)) optionalServices.push(u);
  });

  if (customServiceUuid) {
    const cleaned = customServiceUuid.trim().toLowerCase();
    if (cleaned && !optionalServices.includes(cleaned)) {
      optionalServices.push(cleaned);
    }
  }

  return navigator.bluetooth.requestDevice({ acceptAllDevices: true, optionalServices });
}

/** GATT service the 4BARCODE / OFFNOVA 2043PB TSPL label printers advertise (Nordic UART clone). */
export const FOUR_BARCODE_SERVICE_UUID = 'e7810a71-73ae-499d-8c15-faa9aef0c3f2';

/** Name prefixes seen on 4BARCODE / OFFNOVA 2043PB devices, matching the {@link isTsplOnlyPrinterName} heuristic. */
const FOUR_BARCODE_NAME_PREFIXES = ['4B-', 'OFFNOVA', '2043'];

/**
 * Opens the Bluetooth device chooser restricted to 4BARCODE / OFFNOVA TSPL label
 * printers only (by advertised service UUID or name prefix), instead of listing
 * every nearby BLE device like {@link requestBluetoothDevice} does.
 */
export async function requestFourBarcodePrinterDevice(): Promise<BluetoothDevice> {
  if (!navigator.bluetooth) {
    throw new Error('Web Bluetooth is not supported in this browser. Please use Chrome/Edge on localhost or HTTPS.');
  }

  const optionalServices: Array<string | number> = KNOWN_BLE_SERVICES.map((s) => s.uuid);
  SHORT_BLE_SERVICE_UUIDS.forEach((u) => {
    if (!optionalServices.includes(u)) optionalServices.push(u);
  });
  if (!optionalServices.includes(FOUR_BARCODE_SERVICE_UUID)) optionalServices.push(FOUR_BARCODE_SERVICE_UUID);

  return navigator.bluetooth.requestDevice({
    filters: [{ services: [FOUR_BARCODE_SERVICE_UUID] }, ...FOUR_BARCODE_NAME_PREFIXES.map((namePrefix) => ({ namePrefix }))],
    optionalServices
  });
}

export interface BleServiceOption {
  uuid: string;
  label: string;
  isKnown: boolean;
  isExcluded: boolean;
}

export async function discoverGattServices(server: BluetoothRemoteGATTServer): Promise<{ services: BluetoothRemoteGATTService[]; options: BleServiceOption[]; recommended: BluetoothRemoteGATTService | null }> {
  const services = await server.getPrimaryServices();

  const options: BleServiceOption[] = services.map((service) => {
    const uuidLower = service.uuid.toLowerCase();
    const isExcluded = EXCLUDED_GATT_SERVICES.includes(uuidLower);
    const known = KNOWN_BLE_SERVICES.find((k) => k.uuid.toLowerCase() === uuidLower);
    return {
      uuid: service.uuid,
      label: known ? `✔ ${known.name} (${service.uuid.slice(0, 8)}...)` : `Service: ${service.uuid.slice(0, 8)}...`,
      isKnown: Boolean(known),
      isExcluded
    };
  });

  const recommended = services.find((s) => !EXCLUDED_GATT_SERVICES.includes(s.uuid.toLowerCase())) || services[0] || null;

  return { services, options, recommended };
}

export interface BleCharacteristicOption {
  uuid: string;
  label: string;
  canWrite: boolean;
}

export async function discoverCharacteristics(service: BluetoothRemoteGATTService): Promise<{ characteristics: BluetoothRemoteGATTCharacteristic[]; options: BleCharacteristicOption[]; recommended: BluetoothRemoteGATTCharacteristic | null }> {
  const characteristics = await service.getCharacteristics();

  const options: BleCharacteristicOption[] = characteristics.map((char) => {
    const props = char.properties;
    const canWrite = props.write || props.writeWithoutResponse;
    const propDesc = [props.write ? 'write' : '', props.writeWithoutResponse ? 'writeNoResp' : '', props.read ? 'read' : '', props.notify ? 'notify' : '']
      .filter(Boolean)
      .join(', ');
    return {
      uuid: char.uuid,
      label: `${char.uuid.slice(0, 8)}... [${propDesc}]${canWrite ? ' ✔ (Writable)' : ''}`,
      canWrite: Boolean(canWrite)
    };
  });

  const recommended = characteristics.find((c) => c.properties.write || c.properties.writeWithoutResponse) || characteristics[0] || null;

  return { characteristics, options, recommended };
}

/**
 * Scans every primary GATT service on a connected device for the first
 * characteristic that supports write/writeWithoutResponse. Used by the
 * simpler single-button print flows (quick-print home page, badge printer)
 * that don't expose a service/characteristic picker.
 */
export async function findFirstWritableCharacteristic(
  server: BluetoothRemoteGATTServer
): Promise<{ service: BluetoothRemoteGATTService; characteristic: BluetoothRemoteGATTCharacteristic } | null> {
  const services = await server.getPrimaryServices();
  for (const service of services) {
    try {
      const chars = await service.getCharacteristics();
      const writable = chars.find((c) => c.properties.write || c.properties.writeWithoutResponse);
      if (writable) return { service, characteristic: writable };
    } catch {
      // Ignore and keep scanning other services.
    }
  }
  return null;
}

/** Heuristic used to detect OFFNOVA / 4BARCODE label printers, which only understand TSPL, not ESC/POS. */
export function isTsplOnlyPrinterName(deviceName: string | undefined): boolean {
  const upper = (deviceName || '').toUpperCase();
  return upper.includes('2043') || upper.includes('4B-') || upper.includes('OFFNOVA');
}

export type BleWriteMode = 'auto' | 'withResponse' | 'withoutResponse';

export interface SendOptions {
  chunkSize?: number;
  chunkDelay?: number;
  onProgress?: (percent: number) => void;
  /** Checked before every chunk; when aborted, throws a `DOMException('AbortError')` so an in-progress send can be cancelled mid-transfer. */
  signal?: AbortSignal;
}

export async function sendViaBluetooth(characteristic: BluetoothRemoteGATTCharacteristic, bytes: Uint8Array, writeMode: BleWriteMode = 'auto', options: SendOptions = {}): Promise<void> {
  const { chunkSize = 20, chunkDelay = 20, onProgress, signal } = options;
  const totalChunks = Math.ceil(bytes.length / chunkSize) || 1;

  for (let i = 0; i < bytes.length; i += chunkSize) {
    if (signal?.aborted) {
      throw new DOMException('Print cancelled', 'AbortError');
    }

    const chunk = bytes.slice(i, i + chunkSize);

    if (writeMode === 'withResponse') {
      if (typeof characteristic.writeValueWithResponse === 'function') {
        await characteristic.writeValueWithResponse(chunk);
      } else {
        await characteristic.writeValue(chunk);
      }
    } else if (writeMode === 'withoutResponse') {
      if (typeof characteristic.writeValueWithoutResponse === 'function') {
        await characteristic.writeValueWithoutResponse(chunk);
      } else {
        await characteristic.writeValue(chunk);
      }
    } else {
      try {
        if (characteristic.properties.writeWithoutResponse && typeof characteristic.writeValueWithoutResponse === 'function') {
          await characteristic.writeValueWithoutResponse(chunk);
        } else {
          await characteristic.writeValue(chunk);
        }
      } catch {
        await characteristic.writeValue(chunk);
      }
    }

    const currentChunkIdx = Math.floor(i / chunkSize) + 1;
    if (onProgress) onProgress(Math.round((currentChunkIdx / totalChunks) * 100));

    if (chunkDelay > 0 && i + chunkSize < bytes.length) {
      await new Promise((r) => setTimeout(r, chunkDelay));
    }
  }
}

// ────────────────────────────────────────────────────────────
// PATH B: Direct Web Serial (USB / Bluetooth COM port)
// ────────────────────────────────────────────────────────────

export async function connectWebSerial(baudRate = 9600): Promise<SerialPort> {
  if (!navigator.serial) {
    throw new Error('Web Serial API is not supported in this browser. Use Google Chrome or MS Edge.');
  }

  const port = await navigator.serial.requestPort();
  await port.open({ baudRate, dataBits: 8, stopBits: 1, parity: 'none', flowControl: 'none' });

  try {
    await port.setSignals({ dataTerminalReady: true, requestToSend: true });
  } catch {
    // Non-fatal — some adapters don't support signal control.
  }

  return port;
}

export async function disconnectWebSerial(port: SerialPort): Promise<void> {
  await port.close();
}

export async function sendViaWebSerial(port: SerialPort, bytes: Uint8Array, onProgress?: (percent: number) => void): Promise<void> {
  if (!port.writable) {
    throw new Error('Web Serial port is not open. Connect Web Serial (USB/COM) first.');
  }
  const writer = port.writable.getWriter();
  try {
    await writer.write(bytes);
    if (onProgress) onProgress(100);
  } finally {
    writer.releaseLock();
  }
}

// ────────────────────────────────────────────────────────────
// PATH C: Direct WebUSB
// ────────────────────────────────────────────────────────────

export interface WebUSBConnection {
  device: USBDevice;
  endpointNumber: number;
}

export async function connectWebUSB(): Promise<WebUSBConnection> {
  if (!navigator.usb) {
    throw new Error('WebUSB API is not supported in this browser. Use Google Chrome or MS Edge.');
  }

  const device = await navigator.usb.requestDevice({ filters: [] });
  await device.open();
  await device.selectConfiguration(1);
  await device.claimInterface(0);

  const iface = device.configuration?.interfaces[0];
  const alternate = iface?.alternates[0];
  const outEndpoint = alternate?.endpoints.find((e) => e.direction === 'out' && e.type === 'bulk');

  if (!outEndpoint) {
    throw new Error('No bulk OUT endpoint found on USB interface.');
  }

  return { device, endpointNumber: outEndpoint.endpointNumber };
}

export async function disconnectWebUSB(device: USBDevice): Promise<void> {
  await device.close();
}

export async function sendViaWebUSB(connection: WebUSBConnection, bytes: Uint8Array, onProgress?: (percent: number) => void): Promise<void> {
  if (!connection.device.opened) {
    throw new Error('WebUSB device is not opened. Connect Direct WebUSB first.');
  }
  await connection.device.transferOut(connection.endpointNumber || 1, bytes);
  if (onProgress) onProgress(100);
}

// ────────────────────────────────────────────────────────────
// PATH D: Node.js serial bridge (/api/status, /api/ports, /api/print)
// ────────────────────────────────────────────────────────────

export interface BridgeStatus {
  available: boolean;
  platform?: string;
  nodeVersion?: string;
}

export async function checkBridgeStatus(): Promise<BridgeStatus> {
  try {
    const res = await fetch('/api/status');
    if (!res.ok) throw new Error('Bridge returned ' + res.status);
    const data = await res.json();
    return { available: true, platform: data.platform, nodeVersion: data.nodeVersion };
  } catch {
    return { available: false };
  }
}

export interface SerialPortInfo {
  path: string;
  friendlyName: string;
  manufacturer: string;
  vendorId?: string;
  productId?: string;
  serialNumber?: string;
}

export async function fetchSerialPorts(): Promise<SerialPortInfo[]> {
  const res = await fetch('/api/ports');
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  return data.ports || [];
}

export async function sendViaSerialBridge(port: string, baudRate: number, bytes: Uint8Array): Promise<{ success: boolean; message: string; bytesSent: number }> {
  const rawBytesArray = Array.from(bytes);
  const res = await fetch('/api/print', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ port, baudRate, rawBytes: rawBytesArray })
  });

  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return data;
}
