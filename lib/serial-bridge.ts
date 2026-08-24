/**
 * Server-only loader for the native `serialport` module, used by the
 * /api/status, /api/ports, and /api/print route handlers (Path D bridge).
 * Ported from the try/require guard in the legacy server.js. Only ever
 * imported from Route Handlers, which already run exclusively on the server.
 */

type SerialPortModule = typeof import('serialport');

let cached: SerialPortModule['SerialPort'] | null = null;
let attempted = false;

export async function getSerialPortCtor(): Promise<SerialPortModule['SerialPort'] | null> {
  if (attempted) return cached;
  attempted = true;
  try {
    const mod = await import('serialport');
    cached = mod.SerialPort;
  } catch (err) {
    console.warn('Warning: serialport package not yet initialized or compiled:', (err as Error).message);
    cached = null;
  }
  return cached;
}
