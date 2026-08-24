import { NextResponse } from 'next/server';
import { getSerialPortCtor } from '@/lib/serial-bridge';

interface PrintRequestBody {
  port?: string;
  baudRate?: number;
  rawBytes?: number[];
  hexString?: string;
  rawText?: string;
}

export async function POST(request: Request) {
  const SerialPort = await getSerialPortCtor();

  if (!SerialPort) {
    return NextResponse.json({ error: 'SerialPort module is not available on this server.' }, { status: 500 });
  }

  const body: PrintRequestBody = await request.json();
  const { port, baudRate = 9600, rawBytes, hexString, rawText } = body;

  if (!port) {
    return NextResponse.json({ error: 'Missing required field: "port" (e.g. "COM3")' }, { status: 400 });
  }

  let bufferToSend: Buffer;
  if (Array.isArray(rawBytes)) {
    bufferToSend = Buffer.from(rawBytes);
  } else if (typeof hexString === 'string') {
    const cleanedHex = hexString.replace(/[^0-9a-fA-F]/g, '');
    bufferToSend = Buffer.from(cleanedHex, 'hex');
  } else if (typeof rawText === 'string') {
    bufferToSend = Buffer.from(rawText, 'utf-8');
  } else {
    return NextResponse.json({ error: 'Missing print data: provide "rawBytes" (array of numbers), "hexString", or "rawText".' }, { status: 400 });
  }

  console.log(`[Bridge] Received print request for ${port} @ ${baudRate} baud (${bufferToSend.length} bytes)`);

  const serial = new SerialPort({ path: port, baudRate: parseInt(String(baudRate), 10) || 9600, autoOpen: false, hupcl: false });

  try {
    await new Promise<void>((resolve, reject) => {
      serial.open((err) => (err ? reject(err) : resolve()));
    });
  } catch (err) {
    console.error(`[Bridge] Failed to open port ${port}:`, (err as Error).message);
    return NextResponse.json(
      { error: `Could not open port ${port}: ${(err as Error).message}. Ensure printer is paired, turned on, and port is not in use by another app.` },
      { status: 500 }
    );
  }

  serial.set({ dtr: true, rts: true }, (setErr) => {
    if (setErr) console.warn('[Bridge] Could not set DTR/RTS:', setErr.message);
  });

  console.log(`[Bridge] Port ${port} opened successfully. Writing ${bufferToSend.length} bytes...`);

  try {
    await new Promise<void>((resolve, reject) => {
      serial.write(bufferToSend, (writeErr) => (writeErr ? reject(writeErr) : resolve()));
    });

    await new Promise<void>((resolve) => {
      serial.drain((drainErr) => {
        if (drainErr) console.warn('[Bridge] Drain warning:', drainErr.message);
        resolve();
      });
    });

    setTimeout(() => {
      serial.close((closeErr) => {
        if (closeErr) console.warn(`[Bridge] Close warning on ${port}:`, closeErr.message);
        else console.log(`[Bridge] Print job sent and ${port} closed cleanly.`);
      });
    }, 300);

    return NextResponse.json({ success: true, message: `Successfully sent ${bufferToSend.length} bytes to ${port}`, bytesSent: bufferToSend.length });
  } catch (err) {
    console.error(`[Bridge] Write error on ${port}:`, (err as Error).message);
    serial.close();
    return NextResponse.json({ error: `Write failed: ${(err as Error).message}` }, { status: 500 });
  }
}
