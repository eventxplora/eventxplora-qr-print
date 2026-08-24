import { NextResponse } from 'next/server';
import { getSerialPortCtor } from '@/lib/serial-bridge';

export async function GET() {
  const SerialPort = await getSerialPortCtor();

  if (!SerialPort) {
    return NextResponse.json({ error: 'SerialPort module not loaded. Please ensure serialport is installed properly.' }, { status: 500 });
  }

  try {
    const ports = await SerialPort.list();
    const formattedPorts = ports.map((p) => ({
      path: p.path,
      friendlyName: p.friendlyName || p.path,
      manufacturer: p.manufacturer || 'Generic / Bluetooth Serial',
      vendorId: p.vendorId,
      productId: p.productId,
      serialNumber: p.serialNumber
    }));

    return NextResponse.json({ ports: formattedPorts });
  } catch (err) {
    console.error('Error listing serial ports:', err);
    return NextResponse.json({ error: 'Failed to list COM ports: ' + (err as Error).message }, { status: 500 });
  }
}
