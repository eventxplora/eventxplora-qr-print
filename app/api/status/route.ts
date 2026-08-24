import { NextResponse } from 'next/server';
import { getSerialPortCtor } from '@/lib/serial-bridge';

export async function GET() {
  const SerialPort = await getSerialPortCtor();
  return NextResponse.json({
    status: 'online',
    timestamp: new Date().toISOString(),
    serialPortAvailable: Boolean(SerialPort),
    nodeVersion: process.version,
    platform: process.platform
  });
}
