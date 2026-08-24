'use client';

import { useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import styles from './custom-print.module.css';
import { findFirstWritableCharacteristic, requestBluetoothDevice, sendViaBluetooth } from '@/lib/printer/connection';

// Label spec: 72mm × 50mm @ 203dpi = 576 × 400 dots
const LABEL_W_DOTS = 576;

// ROMAN.TTF size 14 is actually quite wide. A char width of 22 dots works much better for centering.
const CHAR_WIDTH_DOTS = 22;
const MAX_NAME_CHARS = 20; // threshold before shortening kicks in

// QR code position (from original XPML). X=107, Y=116, size=4 module → ~140 dots.
const QR_X = 107;
const QR_Y = 116;
const QR_SIZE_DOTS = 140;

const NAME_Y = 20;
const BADGE_LABEL_Y = 355;
const BOTTOM_Y = 349;

// Display canvas: maintain 72:50 ratio, max width ~520px
const DISPLAY_W = 504;
const DISPLAY_H = Math.round(DISPLAY_W * (400 / LABEL_W_DOTS));
const SCALE = DISPLAY_W / LABEL_W_DOTS;

const TITLE_MAP: Record<string, string> = {
  professor: 'Prof',
  doctor: 'Dr',
  'dr.': 'Dr',
  advocate: 'Adv',
  'adv.': 'Adv',
  honourable: 'Hon',
  honorable: 'Hon',
  reverend: 'Rev',
  captain: 'Capt',
  major: 'Maj',
  colonel: 'Col',
  brigadier: 'Brig',
  general: 'Gen',
  engineer: 'Er',
  chartered: 'CA',
  sir: 'Sir',
  mr: 'Mr',
  'mr.': 'Mr',
  mrs: 'Mrs',
  'mrs.': 'Mrs',
  ms: 'Ms',
  'ms.': 'Ms',
  dr: 'Dr',
  prof: 'Prof',
  'prof.': 'Prof'
};

/**
 * Shortened display name for the thermal label. Strategy (in order):
 * 1. Return full name if <= MAX_NAME_CHARS
 * 2. Shorten a known title prefix
 * 3. Reduce middle names to initials
 * 4. Reduce first name to initial too (keep last name full)
 * 5. Hard truncate at MAX_NAME_CHARS
 */
function compactUsername(fullName: string, maxChars = MAX_NAME_CHARS): string {
  if (!fullName || !fullName.trim()) return '';
  const name = fullName.trim();
  if (name.length <= maxChars) return name;

  const parts = name.split(/\s+/);
  if (parts.length === 0) return name;

  let titleShort: string | null = null;
  let nameParts = [...parts];
  const firstLower = parts[0].toLowerCase().replace(/\.$/, '');
  if (TITLE_MAP[firstLower]) {
    titleShort = TITLE_MAP[firstLower];
    nameParts = parts.slice(1);
  } else if (TITLE_MAP[parts[0].toLowerCase()]) {
    titleShort = TITLE_MAP[parts[0].toLowerCase()];
    nameParts = parts.slice(1);
  }

  function build(titlePart: string | null, nameArr: string[]): string {
    const arr = titlePart ? [titlePart, ...nameArr] : nameArr;
    return arr.join(' ');
  }

  {
    const candidate = build(titleShort, nameParts);
    if (candidate.length <= maxChars) return candidate;
  }

  if (nameParts.length >= 3) {
    const first = nameParts[0];
    const last = nameParts[nameParts.length - 1];
    const midInitials = nameParts.slice(1, -1).map((p) => p[0].toUpperCase() + '.');
    const candidate = build(titleShort, [first, ...midInitials, last]);
    if (candidate.length <= maxChars) return candidate;
  }

  if (nameParts.length >= 2) {
    const last = nameParts[nameParts.length - 1];
    const first = nameParts[0];
    const candidate = build(titleShort, [first, last]);
    if (candidate.length <= maxChars) return candidate;
  }

  if (nameParts.length >= 2) {
    const last = nameParts[nameParts.length - 1];
    const firstInitial = nameParts[0][0].toUpperCase() + '.';
    const candidate = build(titleShort, [firstInitial, last]);
    if (candidate.length <= maxChars) return candidate;
  }

  const raw = build(titleShort, nameParts);
  return raw.substring(0, maxChars - 1) + '…';
}

function centeredX(text: string, charWidthDots = CHAR_WIDTH_DOTS): number {
  const textWidthDots = text.length * charWidthDots;
  const x = Math.round((LABEL_W_DOTS - textWidthDots) / 2);
  return Math.max(0, x);
}

interface BadgeFields {
  name: string;
  phone: string;
  email: string;
  badgeLabel: string;
  bottomRight: string;
  bottomLeft: string;
  scannerId: string;
  qty: number;
}

function buildXpml(fields: BadgeFields): string {
  const rawName = fields.name.trim();
  const phone = fields.phone.trim();
  const email = fields.email.trim();
  const badgeLabel = fields.badgeLabel.trim();
  const bottomRight = fields.bottomRight.trim() || 'Pavitram Sohala';
  const bottomLeft = fields.bottomLeft.trim() || 'RMBF INT. BIZNEXT 2025';
  const scannerId = fields.scannerId.trim() || 'SCANNER_ID';
  const qty = fields.qty || 1;

  const displayName = compactUsername(rawName);
  const nameX = centeredX(displayName);
  const badgeLabelX = badgeLabel ? centeredX(badgeLabel, 11) : 0;

  const emailLine = email ? `EMAIL:${email}` : `EMAIL:`;
  const qrData = `BEGIN:VCARD\r\nVERSION:3.0\r\nFN:${rawName || 'N/A'}\r\nTEL;TYPE=CELL:${phone || ''}\r\n${emailLine}\r\nPRODID:${scannerId}\r\nEND:VCARD`;

  const lines: string[] = [];
  lines.push(`<xpml><page quantity='0' pitch='50.0 mm'></xpml>SIZE 72 mm, 50 mm`);
  lines.push(`GAP 3 mm, 0 mm`);
  lines.push(`SET RIBBON OFF`);
  lines.push(`DIRECTION 0,0`);
  lines.push(`REFERENCE 0,0`);
  lines.push(`OFFSET 0 mm`);
  lines.push(`SET PEEL OFF`);
  lines.push(`SET CUTTER OFF`);
  lines.push(`<xpml></page></xpml><xpml><page quantity='${qty}' pitch='50.0 mm'></xpml>SET TEAR ON`);
  lines.push(`CLS`);
  lines.push(`QRCODE ${QR_X},${QR_Y},L,4,A,0,M2,S7,"${qrData}"`);
  lines.push(``);
  lines.push(`CODEPAGE 1252`);
  lines.push(``);
  if (badgeLabel) {
    lines.push(`TEXT ${badgeLabelX},${BADGE_LABEL_Y},"ROMAN.TTF",0,1,16,"${badgeLabel.toUpperCase()}"`);
  }
  if (displayName) {
    lines.push(`TEXT ${nameX},${NAME_Y},"ROMAN.TTF",0,1,14,"${displayName}"`);
  }
  lines.push(`TEXT 132,${BOTTOM_Y},"0",0,11,10,"${bottomRight}"`);
  lines.push(`TEXT 38,${BOTTOM_Y},"0",0,11,10,"${bottomLeft}"`);
  lines.push(``);
  lines.push(`PRINT ${qty},1`);
  lines.push(`<xpml></page></xpml><xpml><end/></xpml>`);

  return lines.join('\r\n');
}

function sanitizeXpmlForPrint(xpml: string): string {
  return (
    xpml
      .split(/\r?\n/)
      .map((line) => {
        let l = line.trim();
        l = l
          .replace(/<xpml[^>]*>/gi, '')
          .replace(/<\/xpml>/gi, '')
          .replace(/<page[^>]*>/gi, '')
          .replace(/<\/page>/gi, '')
          .replace(/<end[^>]*\/?>/gi, '')
          .trim();
        return l;
      })
      .filter(Boolean)
      .join('\r\n') + '\r\n'
  );
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function drawFinderSquare(ctx: CanvasRenderingContext2D, x: number, y: number, size: number) {
  ctx.strokeStyle = 'rgba(255,255,255,0.8)';
  ctx.lineWidth = 2;
  ctx.strokeRect(x, y, size, size);
  ctx.fillStyle = 'rgba(255,255,255,0.6)';
  const inner = size * 0.4;
  ctx.fillRect(x + (size - inner) / 2, y + (size - inner) / 2, inner, inner);
}

function dotsToCanvas(dotX: number, dotY: number) {
  return { x: dotX * SCALE, y: dotY * SCALE };
}

function drawPreview(ctx: CanvasRenderingContext2D, fields: BadgeFields) {
  const rawName = fields.name.trim();
  const badgeLabel = fields.badgeLabel.trim();
  const bottomRight = fields.bottomRight.trim() || 'Pavitram Sohala';
  const bottomLeft = fields.bottomLeft.trim() || 'RMBF INT. BIZNEXT 2025';
  const displayName = compactUsername(rawName);
  const nameX = centeredX(displayName);
  const badgeLabelX = badgeLabel ? centeredX(badgeLabel, 11) : 0;

  ctx.clearRect(0, 0, DISPLAY_W, DISPLAY_H);

  ctx.fillStyle = '#ffffff';
  roundRect(ctx, 0, 0, DISPLAY_W, DISPLAY_H, 6);
  ctx.fill();

  ctx.strokeStyle = 'rgba(0,0,0,0.03)';
  ctx.lineWidth = 0.5;
  for (let y = 0; y < DISPLAY_H; y += 10) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(DISPLAY_W, y);
    ctx.stroke();
  }

  ctx.strokeStyle = 'rgba(0,0,0,0.15)';
  ctx.lineWidth = 1;
  roundRect(ctx, 0.5, 0.5, DISPLAY_W - 1, DISPLAY_H - 1, 6);
  ctx.stroke();

  const qrPos = dotsToCanvas(QR_X, QR_Y);
  const qrSize = QR_SIZE_DOTS * SCALE;

  ctx.fillStyle = '#1a1a2e';
  roundRect(ctx, qrPos.x, qrPos.y, qrSize, qrSize, 3);
  ctx.fill();

  ctx.fillStyle = 'rgba(255,255,255,0.1)';
  for (let r = 0; r < 7; r++) {
    for (let c = 0; c < 7; c++) {
      if ((r + c) % 2 === 0) {
        ctx.fillRect(qrPos.x + c * (qrSize / 7) + 2, qrPos.y + r * (qrSize / 7) + 2, qrSize / 7 - 4, qrSize / 7 - 4);
      }
    }
  }

  drawFinderSquare(ctx, qrPos.x + 3, qrPos.y + 3, qrSize * 0.22);
  drawFinderSquare(ctx, qrPos.x + qrSize - qrSize * 0.22 - 3, qrPos.y + 3, qrSize * 0.22);
  drawFinderSquare(ctx, qrPos.x + 3, qrPos.y + qrSize - qrSize * 0.22 - 3, qrSize * 0.22);

  ctx.fillStyle = 'rgba(255,255,255,0.5)';
  ctx.font = `bold ${Math.round(qrSize * 0.12)}px monospace`;
  ctx.textAlign = 'center';
  ctx.fillText('QR', qrPos.x + qrSize / 2, qrPos.y + qrSize / 2 + 4);

  if (displayName) {
    const namePos = dotsToCanvas(nameX, NAME_Y);
    const nameFontSize = Math.max(8, Math.round(14 * SCALE * 0.85));
    ctx.fillStyle = '#111';
    ctx.font = `bold ${nameFontSize}px 'Arial Narrow', Arial, sans-serif`;
    ctx.textAlign = 'left';
    ctx.fillText(displayName, namePos.x, namePos.y + nameFontSize);
  }

  if (badgeLabel) {
    const blPos = dotsToCanvas(badgeLabelX, BADGE_LABEL_Y);
    const blFontSize = Math.max(7, Math.round(16 * SCALE * 0.9));
    ctx.fillStyle = '#1a1a2e';
    ctx.font = `900 ${blFontSize}px 'Arial', sans-serif`;
    ctx.textAlign = 'left';
    ctx.fillText(badgeLabel.toUpperCase(), blPos.x, blPos.y + blFontSize * 0.7);
  }

  const btFontSize = Math.max(5, Math.round(10 * SCALE * 0.85));
  ctx.font = `${btFontSize}px monospace`;
  ctx.fillStyle = '#444';

  const btRightPos = dotsToCanvas(132, BOTTOM_Y);
  ctx.textAlign = 'left';
  ctx.fillText(bottomRight, btRightPos.x, btRightPos.y + btFontSize);

  const btLeftPos = dotsToCanvas(38, BOTTOM_Y);
  ctx.textAlign = 'left';
  ctx.fillText(bottomLeft, btLeftPos.x, btLeftPos.y + btFontSize);

  ctx.strokeStyle = 'rgba(0,0,0,0.08)';
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  ctx.moveTo(0, DISPLAY_H - 1);
  ctx.lineTo(DISPLAY_W, DISPLAY_H - 1);
  ctx.stroke();
  ctx.setLineDash([]);
}

type ToastType = 'success' | 'error' | 'warn' | 'info';
interface ToastItem {
  id: number;
  msg: string;
  type: ToastType;
}
const TOAST_ICON: Record<ToastType, string> = { success: '✅', error: '❌', warn: '⚠️', info: 'ℹ️' };

type DotState = 'idle' | 'connecting' | 'connected';
type StatusType = '' | 'ok' | 'err' | 'busy';

export default function CustomPrintPage() {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [badgeLabel, setBadgeLabel] = useState('');
  const [bottomRight, setBottomRight] = useState('Pavitram Sohala');
  const [bottomLeft, setBottomLeft] = useState('RMBF INT. BIZNEXT 2025');
  const [scannerId, setScannerId] = useState('');
  const [qty, setQty] = useState(1);

  const [dotState, setDotState] = useState<DotState>('idle');
  const [btLabel, setBtLabel] = useState('Disconnected');
  const [printing, setPrinting] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [status, setStatus] = useState<{ msg: string; type: StatusType }>({ msg: 'Connect Bluetooth printer to enable printing.', type: '' });
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const deviceRef = useRef<BluetoothDevice | null>(null);
  const characteristicRef = useRef<BluetoothRemoteGATTCharacteristic | null>(null);
  const toastIdRef = useRef(0);
  const formIdPrefix = useId();

  const fields: BadgeFields = { name, phone, email, badgeLabel, bottomRight, bottomLeft, scannerId, qty };
  const displayName = compactUsername(name.trim());
  const xpml = buildXpml(fields);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!ctx) return;
    drawPreview(ctx, fields);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name, badgeLabel, bottomRight, bottomLeft]);

  function showToast(msg: string, type: ToastType = 'info') {
    const id = ++toastIdRef.current;
    setToasts((prev) => [...prev, { id, msg, type }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3500);
  }

  function adjustQty(delta: number) {
    setQty((prev) => Math.max(1, Math.min(99, prev + delta)));
  }

  function handleDisconnected() {
    characteristicRef.current = null;
    deviceRef.current = null;
    setDotState('idle');
    setBtLabel('Disconnected');
    setStatus({ msg: 'Printer disconnected.', type: '' });
    showToast('Printer disconnected', 'warn');
  }

  async function toggleBluetooth() {
    const device = deviceRef.current;
    if (device && device.gatt?.connected) {
      device.gatt.disconnect();
      handleDisconnected();
      return;
    }

    if (!navigator.bluetooth) {
      showToast('Web Bluetooth not supported. Please use Chrome or Edge.', 'error');
      return;
    }

    try {
      setDotState('connecting');
      setBtLabel('Scanning...');
      setStatus({ msg: 'Select your printer in the browser popup...', type: 'busy' });

      const newDevice = await requestBluetoothDevice();
      deviceRef.current = newDevice;
      newDevice.addEventListener('gattserverdisconnected', handleDisconnected);

      setBtLabel('Connecting...');
      const server = await newDevice.gatt!.connect();

      const found = await findFirstWritableCharacteristic(server);
      if (!found) throw new Error('No writable BLE characteristic found on this printer.');

      characteristicRef.current = found.characteristic;
      setDotState('connected');
      setBtLabel(newDevice.name || 'Printer');
      setStatus({ msg: `Connected to ${newDevice.name || 'printer'}. Ready to print!`, type: 'ok' });
      showToast(`Connected: ${newDevice.name || 'Printer'}`, 'success');
    } catch (err) {
      handleDisconnected();
      const error = err as Error & { name?: string };
      if (error.name !== 'NotFoundError') {
        showToast('Bluetooth error: ' + error.message, 'error');
        setStatus({ msg: 'Connection failed: ' + error.message, type: 'err' });
      } else {
        setStatus({ msg: 'Pairing cancelled.', type: '' });
      }
    }
  }

  async function doPrint() {
    const characteristic = characteristicRef.current;
    const device = deviceRef.current;
    if (!characteristic || !device || !device.gatt?.connected) {
      showToast('Please connect your Bluetooth printer first.', 'error');
      return;
    }
    if (!name.trim()) {
      showToast('Please enter a name before printing.', 'warn');
      return;
    }
    if (!phone.trim()) {
      showToast('Please enter a phone number before printing.', 'warn');
      return;
    }
    if (printing) return;

    setPrinting(true);
    const tsplData = sanitizeXpmlForPrint(buildXpml(fields));
    const bytes = new TextEncoder().encode(tsplData);

    setProgress(0);
    setStatus({ msg: `Sending ${bytes.length} bytes to printer...`, type: 'busy' });

    try {
      await sendViaBluetooth(characteristic, bytes, 'auto', {
        chunkSize: 20,
        chunkDelay: 20,
        onProgress: (pct) => setProgress(pct)
      });

      setStatus({ msg: `✔ Print job sent! (${bytes.length} bytes)`, type: 'ok' });
      showToast('Label printed successfully!', 'success');
      setProgress(100);
      setTimeout(() => setProgress(null), 2000);
    } catch (err) {
      const error = err as Error;
      showToast('Print error: ' + error.message, 'error');
      setStatus({ msg: 'Print failed: ' + error.message, type: 'err' });
      setProgress(null);
    } finally {
      setPrinting(false);
    }
  }

  async function copyXpml() {
    if (!xpml.trim()) {
      showToast('No XPML generated yet. Fill in the form first.', 'warn');
      return;
    }
    try {
      await navigator.clipboard.writeText(xpml);
      showToast('XPML copied to clipboard!', 'success');
    } catch {
      showToast('Could not copy — please select and copy manually.', 'error');
    }
  }

  function downloadXpml() {
    if (!xpml.trim()) {
      showToast('No XPML generated yet.', 'warn');
      return;
    }
    const fileBase = name.trim().replace(/\s+/g, '_') || 'badge';
    const blob = new Blob([xpml], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${fileBase}_label.prn`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Downloaded label .prn file!', 'success');
  }

  const dotClass = dotState === 'connected' ? styles.btDotConnected : dotState === 'connecting' ? styles.btDotConnecting : '';
  const statusClass =
    status.type === 'ok' ? styles.statusBarMsgOk : status.type === 'err' ? styles.statusBarMsgErr : status.type === 'busy' ? styles.statusBarMsgBusy : '';
  const namePreviewClass = !name.trim() ? styles.namePreviewValue : displayName !== name.trim() ? `${styles.namePreviewValue} ${styles.namePreviewValueShort}` : styles.namePreviewValue;

  const inputClass = (val: string) => `${styles.formInput} ${val.trim() ? styles.formInputHasValue : ''}`;

  return (
    <div className={styles.page}>
      <header className={styles.appHeader}>
        <div className={styles.brand}>
          <div className={styles.brandIcon}>🎫</div>
          <div>
            <h1>Custom QR Badge Print</h1>
            <p>Smart label generator · 72 × 50 mm thermal</p>
          </div>
        </div>

        <div className={styles.headerRight}>
          <Link href="/" className={styles.navPill}>
            ← Home
          </Link>
          <Link href="/qrprinting" className={styles.navPill}>
            Studio →
          </Link>

          <div className={styles.btPill}>
            <span className={`${styles.btDot} ${dotClass}`} />
            <span>{btLabel}</span>
          </div>

          <button className={`${styles.btn} ${styles.btnPrimary} ${styles.btnSm}`} onClick={toggleBluetooth}>
            {dotState === 'connected' ? '🔴 Disconnect' : dotState === 'connecting' ? '⏳ Scanning...' : '🔵 Connect BT'}
          </button>
        </div>
      </header>

      <div className={styles.workspace}>
        <div>
          <div className={styles.card}>
            <div className={styles.cardHeader}>
              <div className={styles.cardHeaderIcon}>📝</div>
              <div>
                <h2>Badge Details</h2>
                <p>Fill in details — preview updates live</p>
              </div>
            </div>

            <div className={styles.formGrid}>
              <div className={styles.formGroup}>
                <label className={styles.formLabel} htmlFor={`${formIdPrefix}name`}>
                  Full Name <span className={styles.labelBadge}>Required</span>
                </label>
                <input
                  id={`${formIdPrefix}name`}
                  className={inputClass(name)}
                  type="text"
                  placeholder="e.g. Professor Nilesh Shadashiv Kumar"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </div>

              <div className={styles.namePreviewBar}>
                <span className={styles.namePreviewLabel}>Label will print:</span>
                <span className={namePreviewClass}>{name.trim() ? displayName : '—'}</span>
              </div>

              <div className={styles.formRow}>
                <div className={styles.formGroup}>
                  <label className={styles.formLabel} htmlFor={`${formIdPrefix}phone`}>
                    Phone <span className={styles.labelBadge}>Required</span>
                  </label>
                  <input id={`${formIdPrefix}phone`} className={inputClass(phone)} type="tel" placeholder="+91 98765 43210" value={phone} onChange={(e) => setPhone(e.target.value)} />
                </div>
                <div className={styles.formGroup}>
                  <label className={styles.formLabel} htmlFor={`${formIdPrefix}email`}>
                    Email <span className={`${styles.labelBadge} ${styles.labelBadgeOptional}`}>Optional</span>
                  </label>
                  <input id={`${formIdPrefix}email`} className={inputClass(email)} type="email" placeholder="name@domain.com" value={email} onChange={(e) => setEmail(e.target.value)} />
                </div>
              </div>

              <div className={styles.sectionDivider}>
                <span>Label Options</span>
              </div>

              <div className={styles.formGroup}>
                <label className={styles.formLabel} htmlFor={`${formIdPrefix}badgeLabel`}>
                  Badge Label above QR
                  <span className={`${styles.labelBadge} ${styles.labelBadgeOptional}`}>Optional — leave blank to skip</span>
                </label>
                <input
                  id={`${formIdPrefix}badgeLabel`}
                  className={inputClass(badgeLabel)}
                  type="text"
                  placeholder="e.g.  VIP  /  DELEGATE  /  SPEAKER"
                  value={badgeLabel}
                  onChange={(e) => setBadgeLabel(e.target.value)}
                />
              </div>

              <div className={styles.sectionDivider}>
                <span>Bottom Texts</span>
              </div>

              <div className={styles.formRow}>
                <div className={styles.formGroup}>
                  <label className={styles.formLabel} htmlFor={`${formIdPrefix}bottomRight`}>
                    Bottom Right
                  </label>
                  <input id={`${formIdPrefix}bottomRight`} className={inputClass(bottomRight)} type="text" value={bottomRight} onChange={(e) => setBottomRight(e.target.value)} />
                </div>
                <div className={styles.formGroup}>
                  <label className={styles.formLabel} htmlFor={`${formIdPrefix}bottomLeft`}>
                    Bottom Left
                  </label>
                  <input id={`${formIdPrefix}bottomLeft`} className={inputClass(bottomLeft)} type="text" value={bottomLeft} onChange={(e) => setBottomLeft(e.target.value)} />
                </div>
              </div>

              <div className={styles.sectionDivider}>
                <span>Printer / QR Settings</span>
              </div>

              <div className={styles.formRow}>
                <div className={styles.formGroup}>
                  <label className={styles.formLabel} htmlFor={`${formIdPrefix}scannerId`}>
                    Scanner ID <span className={`${styles.labelBadge} ${styles.labelBadgeOptional}`}>Optional</span>
                  </label>
                  <input id={`${formIdPrefix}scannerId`} className={inputClass(scannerId)} type="text" placeholder="SCANNER_01" value={scannerId} onChange={(e) => setScannerId(e.target.value)} />
                </div>
                <div className={styles.formGroup}>
                  <label className={styles.formLabel}>Quantity</label>
                  <div className={styles.qtyRow}>
                    <button className={styles.qtyBtn} onClick={() => adjustQty(-1)}>
                      −
                    </button>
                    <input
                      className={`${styles.formInput} ${styles.qtyInput}`}
                      type="number"
                      min={1}
                      max={99}
                      value={qty}
                      onChange={(e) => setQty(Math.max(1, Math.min(99, parseInt(e.target.value, 10) || 1)))}
                    />
                    <button className={styles.qtyBtn} onClick={() => adjustQty(1)}>
                      +
                    </button>
                  </div>
                </div>
              </div>
            </div>

            <div className={styles.actionPanel} style={{ marginTop: 18 }}>
              <div className={styles.printRow}>
                <button className={`${styles.btn} ${styles.btnSuccess}`} onClick={doPrint} disabled={dotState !== 'connected' || printing}>
                  {printing ? '⏳ Printing...' : '🖨️ Print Label'}
                </button>
              </div>

              {progress !== null && (
                <div className={`${styles.printProgress} ${styles.printProgressVisible}`}>
                  <div className={styles.printProgressBar} style={{ width: `${progress}%` }} />
                </div>
              )}

              <div className={styles.statusBar}>
                <span className={`${styles.statusBarMsg} ${statusClass}`}>{status.msg}</span>
              </div>
            </div>
          </div>
        </div>

        <div className={styles.rightPanel}>
          <div className={styles.card}>
            <div className={styles.cardHeader}>
              <div className={`${styles.cardHeaderIcon} ${styles.cardHeaderIconGreen}`}>👁</div>
              <div>
                <h2>Label Preview</h2>
                <p>Live visual — 72 × 50 mm label simulation</p>
              </div>
            </div>

            <div className={styles.previewWrapper}>
              <span className={styles.previewTitle}>Label Preview (scaled)</span>
              <canvas ref={canvasRef} className={styles.labelCanvas} width={DISPLAY_W} height={DISPLAY_H} />
              <span className={styles.previewDims}>72mm × 50mm · 203 DPI · 576 × 400 dots</span>
            </div>
          </div>

          <div className={styles.card}>
            <div className={styles.cardHeader}>
              <div className={`${styles.cardHeaderIcon} ${styles.cardHeaderIconBlue}`}>💾</div>
              <div>
                <h2>Generated XPML</h2>
                <p>Ready-to-use TSPL code — copy or send directly</p>
              </div>
            </div>

            <textarea className={styles.xpmlTextarea} readOnly value={xpml} placeholder="Fill in the form to generate XPML..." />

            <div className={styles.xpmlActions}>
              <button className={`${styles.btn} ${styles.btnGhost} ${styles.btnSm}`} onClick={copyXpml}>
                📋 Copy XPML
              </button>
              <button className={`${styles.btn} ${styles.btnGhost} ${styles.btnSm}`} onClick={downloadXpml}>
                ⬇ Download .prn
              </button>
            </div>
          </div>
        </div>
      </div>

      <div className={styles.toastContainer}>
        {toasts.map((t) => (
          <div key={t.id} className={`${styles.toast} ${styles[`toast${t.type.charAt(0).toUpperCase()}${t.type.slice(1)}`]}`}>
            <span>{TOAST_ICON[t.type]}</span>
            <span>{t.msg}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
