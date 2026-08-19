const express = require('express');
const cors = require('cors');
const path = require('path');

let SerialPort = null;
try {
  const serialpkg = require('serialport');
  SerialPort = serialpkg.SerialPort;
} catch (err) {
  console.warn('Warning: serialport package not yet initialized or compiled:', err.message);
}

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// Route for Universal QR / XML / ESC-POS Printing Studio
app.get('/qrprinting', (req, res) => {
  res.sendFile(path.resolve(__dirname, 'public', 'qrprinting.html'));
});

// Route for Custom QR Badge Printing (smart form + auto name adjustment)
app.get('/custom-print', (req, res) => {
  res.sendFile(path.resolve(__dirname, 'public', 'custom-print.html'));
});

// Health check
app.get('/api/status', (req, res) => {
  res.json({
    status: 'online',
    timestamp: new Date().toISOString(),
    serialPortAvailable: Boolean(SerialPort),
    nodeVersion: process.version,
    platform: process.platform
  });
});

// List available Serial / COM ports
app.get('/api/ports', async (req, res) => {
  if (!SerialPort) {
    return res.status(500).json({
      error: 'SerialPort module not loaded. Please ensure serialport is installed properly.'
    });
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

    res.json({ ports: formattedPorts });
  } catch (err) {
    console.error('Error listing serial ports:', err);
    res.status(500).json({ error: 'Failed to list COM ports: ' + err.message });
  }
});

// Print via Serial Port (Path B - Classic Bluetooth SPP / USB COM)
app.post('/api/print', async (req, res) => {
  if (!SerialPort) {
    return res.status(500).json({
      error: 'SerialPort module is not available on this server.'
    });
  }

  const { port, baudRate = 9600, rawBytes, hexString, rawText } = req.body;

  if (!port) {
    return res.status(400).json({ error: 'Missing required field: "port" (e.g. "COM3")' });
  }

  let bufferToSend;
  if (Array.isArray(rawBytes)) {
    bufferToSend = Buffer.from(rawBytes);
  } else if (typeof hexString === 'string') {
    const cleanedHex = hexString.replace(/[^0-9a-fA-F]/g, '');
    bufferToSend = Buffer.from(cleanedHex, 'hex');
  } else if (typeof rawText === 'string') {
    bufferToSend = Buffer.from(rawText, 'utf-8');
  } else {
    return res.status(400).json({
      error: 'Missing print data: provide "rawBytes" (array of numbers), "hexString", or "rawText".'
    });
  }

  console.log(`[Bridge] Received print request for ${port} @ ${baudRate} baud (${bufferToSend.length} bytes)`);

  const serial = new SerialPort({
    path: port,
    baudRate: parseInt(baudRate, 10) || 9600,
    autoOpen: false,
    hupcl: false
  });

  serial.open((err) => {
    if (err) {
      console.error(`[Bridge] Failed to open port ${port}:`, err.message);
      return res.status(500).json({
        error: `Could not open port ${port}: ${err.message}. Ensure printer is paired, turned on, and port is not in use by another app.`
      });
    }

    // Set DTR/RTS high for thermal printer handshaking
    serial.set({ dtr: true, rts: true }, (setErr) => {
      if (setErr) {
        console.warn(`[Bridge] Could not set DTR/RTS:`, setErr.message);
      }
    });

    console.log(`[Bridge] Port ${port} opened successfully. Writing ${bufferToSend.length} bytes...`);

    serial.write(bufferToSend, (writeErr) => {
      if (writeErr) {
        console.error(`[Bridge] Write error on ${port}:`, writeErr.message);
        serial.close();
        return res.status(500).json({ error: `Write failed: ${writeErr.message}` });
      }

      serial.drain((drainErr) => {
        if (drainErr) {
          console.warn(`[Bridge] Drain warning on ${port}:`, drainErr.message);
        }

        // Small grace timeout before closing connection
        setTimeout(() => {
          serial.close((closeErr) => {
            if (closeErr) {
              console.warn(`[Bridge] Close warning on ${port}:`, closeErr.message);
            }
            console.log(`[Bridge] Print job sent and ${port} closed cleanly.`);
          });
        }, 300);

        return res.json({
          success: true,
          message: `Successfully sent ${bufferToSend.length} bytes to ${port}`,
          bytesSent: bufferToSend.length
        });
      });
    });
  });
});

function startServer(portToTry) {
  const server = app.listen(portToTry, () => {
    console.log(`====================================================`);
    console.log(` Thermal Printer Web & Serial Bridge Server Ready!  `);
    console.log(` Local URL:   http://localhost:${portToTry}         `);
    console.log(` Path A (BLE): Open Chrome at http://localhost:${portToTry}`);
    console.log(` Path B (SPP): Bridge API active at /api/print      `);
    console.log(`====================================================`);
  });

  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      console.log(`Port ${portToTry} is in use, trying port ${portToTry + 1}...`);
      startServer(portToTry + 1);
    } else {
      console.error('Server error:', err);
    }
  });
}

const initialPort = parseInt(process.env.PORT, 10) || 3000;
startServer(initialPort);

