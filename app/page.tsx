'use client';

import { useRef, useState } from 'react';
import Link from 'next/link';
import styles from './page.module.css';
import { findFirstWritableCharacteristic, requestBluetoothDevice, sendViaBluetooth } from '@/lib/printer/connection';

const DEFAULT_XPML = `<xpml><page quantity='0' pitch='50.0 mm'></xpml>SIZE 72 mm, 50 mm
GAP 3 mm, 0 mm
SET RIBBON OFF
DIRECTION 0,0
REFERENCE 0,0
OFFSET 0 mm
SET PEEL OFF
SET CUTTER OFF
<xpml></page></xpml><xpml><page quantity='1' pitch='50.0 mm'></xpml>SET TEAR ON
CLS
QRCODE 120,132,L,4,A,0,M2,S7,"BEGIN:VCARD
VERSION:3.0
FN:Bharat Choudhari
TEL;TYPE=CELL:+919999999999
EMAIL:Bharat.choudhari@eventxplora.com
PRODID:{{SCANNER_ID}}
END:VCARD"

CODEPAGE 1252

TEXT 80,24,"0",0,11,10,"BHARAT CHOUDHARI"
TEXT 124,64,"0",0,11,10,"Event Xplora"
TEXT 62,349,"0",0,11,10,"Event Ticketing Partner"

PRINT 1,1
<xpml></page></xpml><xpml><end/></xpml>`;

type DotState = 'idle' | 'connecting' | 'connected';
type StatusTone = 'muted' | 'success' | 'danger';

function sanitizeXPML(raw: string): string {
  const lines = raw.split(/\r?\n/);
  const clean: string[] = [];
  for (const rawLine of lines) {
    let l = rawLine.trim();
    if (!l) continue;
    if (l.startsWith('<xpml') || l.startsWith('</xpml>') || l.startsWith('<page') || l.startsWith('</page>') || l.startsWith('<end')) {
      continue;
    }
    l = l
      .replace(/<xpml[^>]*>/gi, '')
      .replace(/<\/xpml>/gi, '')
      .replace(/<page[^>]*>/gi, '')
      .replace(/<\/page>/gi, '')
      .replace(/<end[^>]*\/?>/gi, '')
      .trim();
    if (l) clean.push(l);
  }
  return clean.join('\r\n') + '\r\n';
}

export default function HomePage() {
  const [dotState, setDotState] = useState<DotState>('idle');
  const [btLabel, setBtLabel] = useState('Printer: Disconnected');
  const [xpmlInput, setXpmlInput] = useState(DEFAULT_XPML);
  const [status, setStatus] = useState<{ msg: string; tone: StatusTone }>({ msg: 'Ready to connect and print.', tone: 'muted' });
  const [printing, setPrinting] = useState(false);

  const deviceRef = useRef<BluetoothDevice | null>(null);
  const characteristicRef = useRef<BluetoothRemoteGATTCharacteristic | null>(null);

  function handleDisconnected() {
    characteristicRef.current = null;
    deviceRef.current = null;
    setDotState('idle');
    setBtLabel('Printer: Disconnected');
    setStatus({ msg: 'Printer disconnected.', tone: 'muted' });
  }

  async function toggleBluetooth() {
    const device = deviceRef.current;
    if (device && device.gatt?.connected) {
      device.gatt.disconnect();
      handleDisconnected();
      return;
    }

    if (!navigator.bluetooth) {
      alert('Web Bluetooth is not supported in this browser. Please use Chrome or Edge.');
      return;
    }

    try {
      setDotState('connecting');
      setBtLabel('Scanning Bluetooth...');
      setStatus({ msg: 'Select your XP-Q600 printer in the popup...', tone: 'muted' });

      const newDevice = await requestBluetoothDevice();
      deviceRef.current = newDevice;
      newDevice.addEventListener('gattserverdisconnected', handleDisconnected);

      setBtLabel('Connecting...');
      const server = await newDevice.gatt!.connect();

      const found = await findFirstWritableCharacteristic(server);
      if (!found) {
        throw new Error('Could not find writable characteristic on this printer.');
      }

      characteristicRef.current = found.characteristic;
      setDotState('connected');
      setBtLabel(`Connected: ${newDevice.name || 'XP-Q600'}`);
      setStatus({ msg: `Connected to ${newDevice.name || 'XP-Q600'}! Ready to print.`, tone: 'success' });
    } catch (err) {
      handleDisconnected();
      const error = err as Error & { name?: string };
      if (error.name !== 'NotFoundError') {
        alert('Bluetooth connection failed: ' + error.message);
        setStatus({ msg: 'Connection error: ' + error.message, tone: 'danger' });
      } else {
        setStatus({ msg: 'Bluetooth pairing cancelled.', tone: 'muted' });
      }
    }
  }

  async function handlePrint() {
    const characteristic = characteristicRef.current;
    const device = deviceRef.current;
    if (!characteristic || !device || !device.gatt?.connected) {
      alert('Please connect your Bluetooth printer first.');
      return;
    }

    const inputVal = xpmlInput.trim();
    if (!inputVal) {
      alert('Please paste XPML code in the text area.');
      return;
    }

    const tsplData = sanitizeXPML(inputVal);
    const bytes = new TextEncoder().encode(tsplData);

    setPrinting(true);
    setStatus({ msg: `Sending ${bytes.length} bytes to printer...`, tone: 'muted' });

    try {
      await sendViaBluetooth(characteristic, bytes, 'auto', { chunkSize: 20, chunkDelay: 20 });
      setStatus({ msg: `✔ Print job sent successfully (${bytes.length} bytes)!`, tone: 'success' });
    } catch (err) {
      const error = err as Error;
      alert('Print error: ' + error.message);
      setStatus({ msg: 'Print failed: ' + error.message, tone: 'danger' });
    } finally {
      setPrinting(false);
    }
  }

  const dotClass = dotState === 'connected' ? styles.btDotConnected : dotState === 'connecting' ? styles.btDotConnecting : '';
  const statusToneClass = status.tone === 'success' ? styles.statusSuccess : status.tone === 'danger' ? styles.statusDanger : '';

  return (
    <div className={styles.page}>
      <div className={styles.container}>
        <header className={styles.header}>
          <div className={styles.titleGroup}>
            <h1>🖨️ XP-Q600 Thermal Printer</h1>
            <p>TSCL / 4Barcode Bluetooth Printing</p>
          </div>
          <Link href="/qrprinting" className={styles.navLink}>
            Universal Print Page &rarr;
          </Link>
          <Link href="/custom-print" className={`${styles.navLink} ${styles.navLinkBadge}`}>
            🎫 Custom Badge Print &rarr;
          </Link>
        </header>

        <div className={styles.card}>
          <div className={styles.bluetoothBar}>
            <div className={styles.btStatus}>
              <span className={`${styles.btDot} ${dotClass}`} />
              <span>{btLabel}</span>
            </div>
            <button className={`${styles.btnBt} ${dotState === 'connected' ? styles.btnBtDisconnect : ''}`} onClick={toggleBluetooth}>
              {dotState === 'connected' ? 'Disconnect' : 'Connect Bluetooth'}
            </button>
          </div>

          <div className={styles.editorLabel}>
            <span>XPML / TSCL File Content</span>
            <span className={styles.editorHint}>Paste your code below</span>
          </div>

          <textarea className={styles.xpmlTextarea} spellCheck={false} value={xpmlInput} onChange={(e) => setXpmlInput(e.target.value)} />

          <button className={styles.btnPrint} onClick={handlePrint} disabled={printing}>
            {printing ? '⏳ Printing...' : '🚀 Send Print'}
          </button>

          <div className={`${styles.statusMsg} ${statusToneClass}`}>{status.msg}</div>
        </div>
      </div>
    </div>
  );
}
