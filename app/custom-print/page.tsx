'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import styles from './custom-print.module.css';
import { findFirstWritableCharacteristic, requestFourBarcodePrinterDevice, sendViaBluetooth } from '@/lib/printer/connection';
import { parseXPMLScript } from '@/lib/xml-parser';
import { compileTemplate } from '@/lib/printer/template-engine';
import { AVAILABLE_FILTERS, mmToDots } from '@/lib/printer/text-pipeline';

const DEFAULT_TEMPLATE = `<xpml><page quantity='0' pitch='50.0 mm'></xpml>SIZE 50 mm, 50 mm
GAP 3 mm, 0 mm
SET RIBBON OFF
DIRECTION 0,0
REFERENCE 0,0
OFFSET 0 mm
SET PEEL OFF
SET CUTTER OFF
<xpml></page></xpml><xpml><page quantity='1' pitch='50.0 mm'></xpml>SET TEAR ON
CLS
QRCODE 120,140,L,4,A,0,M2,S7,"BEGIN:VCARD
VERSION:3.0
FN:{{Primary_Name}}
TEL;TYPE=CELL:{{Primary_Phone}}
EMAIL:{{Primary_Email}}
PRODID:{{SCANNER_ID}}
END:VCARD"

CODEPAGE 1252

BLOCK 0,20,{{LABEL_WIDTH_DOTS}},40,"ROMAN.TTF",0,1,14,0,2,"{{Primary_Name | compactusername | uppercase}}"
BLOCK 0,76,{{LABEL_WIDTH_DOTS}},40,"0",0,9,11,0,2,"{{8a6fd33c-1a27-4d87-97e4-92da8409d188 | slice:0:30}}"
TEXT 20,341,"0",0,11,10,"EVENT TICKETING PARTNER"

PRINT 1,1
<xpml></page></xpml><xpml><end/></xpml>`;

const BLANK_TEXT_TEMPLATE = `<xpml><page quantity='0' pitch='50.0 mm'></xpml>SIZE 50 mm, 50 mm
GAP 3 mm, 0 mm
SET RIBBON OFF
DIRECTION 0,0
REFERENCE 0,0
OFFSET 0 mm
SET PEEL OFF
SET CUTTER OFF
<xpml></page></xpml><xpml><page quantity='1' pitch='50.0 mm'></xpml>SET TEAR ON
CLS
CODEPAGE 1252

BLOCK 0,190,{{LABEL_WIDTH_DOTS}},100,"ROMAN.TTF",0,1,18,0,2,"{{Custom_Text | uppercase}}"

PRINT 1,1
<xpml></page></xpml><xpml><end/></xpml>`;

interface FieldDef {
  key: string;
  id: string;
  label: string;
  value: string;
}

const DEFAULT_FIELDS: Omit<FieldDef, 'key'>[] = [
  { id: 'Primary_Name', label: 'Full Name', value: '' },
  { id: 'Primary_Phone', label: 'Phone', value: '' },
  { id: 'Primary_Email', label: 'Email', value: '' },
  { id: 'SCANNER_ID', label: 'Scanner ID', value: '' },
  { id: '8a6fd33c-1a27-4d87-97e4-92da8409d188', label: 'Secondary Detail', value: '' }
];

const BLANK_TEXT_FIELDS: Omit<FieldDef, 'key'>[] = [{ id: 'Custom_Text', label: 'Badge Text', value: '' }];

interface TemplatePreset {
  id: string;
  name: string;
  description: string;
  template: string;
  fields: Omit<FieldDef, 'key'>[];
}

const TEMPLATE_PRESETS: TemplatePreset[] = [
  {
    id: 'qr-badge',
    name: 'QR Badge (Default)',
    description: 'Full delegate badge with vCard QR code + name fields',
    template: DEFAULT_TEMPLATE,
    fields: DEFAULT_FIELDS
  },
  {
    id: 'blank-text',
    name: 'Blank / Custom Text',
    description: 'No delegate data available — prints one line of text centered on the label',
    template: BLANK_TEXT_TEMPLATE,
    fields: BLANK_TEXT_FIELDS
  }
];

const FIELD_ID_PATTERN = /^[A-Za-z0-9_-]+$/;

function slugifyId(label: string, existing: Set<string>): string {
  let base = label
    .trim()
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!base) base = 'Field';
  let id = base;
  let n = 2;
  while (existing.has(id)) {
    id = `${base}_${n++}`;
  }
  return id;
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

type ToastType = 'success' | 'error' | 'warn' | 'info';
interface ToastItem {
  id: number;
  msg: string;
  type: ToastType;
}
const TOAST_ICON: Record<ToastType, string> = { success: '✅', error: '❌', warn: '⚠️', info: 'ℹ️' };

type StatusType = '' | 'ok' | 'err' | 'busy' | 'warn';

interface ConnectedPrinter {
  id: string;
  name: string;
  device: BluetoothDevice;
  characteristic: BluetoothRemoteGATTCharacteristic;
}

export default function CustomPrintPage() {
  const [selectedTemplateId, setSelectedTemplateId] = useState(TEMPLATE_PRESETS[0].id);
  const [fields, setFields] = useState<FieldDef[]>(() => DEFAULT_FIELDS.map((f, i) => ({ ...f, key: `field-${i}` })));
  const [template, setTemplate] = useState(DEFAULT_TEMPLATE);

  const [printers, setPrinters] = useState<ConnectedPrinter[]>([]);
  const [activePrinterId, setActivePrinterId] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);

  const [copies, setCopies] = useState(1);
  const [printing, setPrinting] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [status, setStatus] = useState<{ msg: string; type: StatusType }>({ msg: 'Connect a 4Barcode printer to enable printing.', type: '' });
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const templateRef = useRef<HTMLTextAreaElement>(null);
  const toastIdRef = useRef(0);
  const fieldKeyRef = useRef(DEFAULT_FIELDS.length);
  const printAbortRef = useRef<AbortController | null>(null);

  const activePrinter = printers.find((p) => p.id === activePrinterId) || null;
  const isConnected = Boolean(activePrinter && activePrinter.device.gatt?.connected);

  const connLabel = printers.length === 0 ? 'No printer connected' : activePrinter ? `${activePrinter.name} (${printers.length} connected)` : `${printers.length} connected`;

  function handlePrinterDisconnected(deviceId: string, deviceName: string) {
    setPrinters((prev) => prev.filter((p) => p.id !== deviceId));
    setActivePrinterId((prev) => (prev === deviceId ? null : prev));
    setStatus({ msg: `${deviceName} disconnected.`, type: '' });
    showToast(`${deviceName} disconnected`, 'warn');
  }

  async function connectNewPrinter() {
    if (!navigator.bluetooth) {
      showToast('Web Bluetooth not supported. Please use Chrome or Edge.', 'error');
      return;
    }

    try {
      setConnecting(true);
      setStatus({ msg: 'Select your 4Barcode printer in the browser popup...', type: 'busy' });

      const newDevice = await requestFourBarcodePrinterDevice();

      const existing = printers.find((p) => p.id === newDevice.id);
      if (existing) {
        setActivePrinterId(existing.id);
        setStatus({ msg: `${existing.name} is already connected — set as active.`, type: 'ok' });
        return;
      }

      newDevice.addEventListener('gattserverdisconnected', () => handlePrinterDisconnected(newDevice.id, newDevice.name || 'Printer'));

      const server = await newDevice.gatt!.connect();
      const found = await findFirstWritableCharacteristic(server);
      if (!found) throw new Error('No writable BLE characteristic found on this printer.');

      const entry: ConnectedPrinter = { id: newDevice.id, name: newDevice.name || 'Printer', device: newDevice, characteristic: found.characteristic };
      setPrinters((prev) => [...prev, entry]);
      setActivePrinterId(entry.id);
      setStatus({ msg: `Connected to ${entry.name}. Ready to print!`, type: 'ok' });
      showToast(`Connected: ${entry.name}`, 'success');
    } catch (err) {
      const error = err as Error & { name?: string };
      if (error.name !== 'NotFoundError') {
        showToast('Bluetooth error: ' + error.message, 'error');
        setStatus({ msg: 'Connection failed: ' + error.message, type: 'err' });
      } else {
        setStatus({ msg: 'Pairing cancelled.', type: '' });
      }
    } finally {
      setConnecting(false);
    }
  }

  function disconnectPrinter(id: string) {
    const printer = printers.find((p) => p.id === id);
    if (printer?.device.gatt?.connected) {
      printer.device.gatt.disconnect();
    } else {
      setPrinters((prev) => prev.filter((p) => p.id !== id));
      setActivePrinterId((prev) => (prev === id ? null : prev));
    }
  }

  function applyTemplatePreset(id: string) {
    const preset = TEMPLATE_PRESETS.find((p) => p.id === id);
    if (!preset) return;
    setSelectedTemplateId(id);
    setTemplate(preset.template);
    setFields(preset.fields.map((f, i) => ({ ...f, key: `field-${i}` })));
    fieldKeyRef.current = preset.fields.length;
    showToast(`Template switched: ${preset.name}`, 'info');
  }

  const valuesRecord = useMemo(() => Object.fromEntries(fields.map((f) => [f.id, f.value])), [fields]);
  const rawParsed = useMemo(() => parseXPMLScript(template), [template]);
  const labelWidthDots = mmToDots(rawParsed.widthMm || 72);
  const compiled = useMemo(() => compileTemplate(template, valuesRecord, { labelWidthDots }), [template, valuesRecord, labelWidthDots]);

  const idCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const f of fields) counts[f.id] = (counts[f.id] || 0) + 1;
    return counts;
  }, [fields]);

  useEffect(() => {
    const preset = TEMPLATE_PRESETS.find((p) => p.id === selectedTemplateId);
    const templateChanged = preset ? template !== preset.template : true;
    const hasFieldValues = fields.some((f) => f.value.trim() !== '');
    const hasConnectedPrinter = printers.length > 0;
    const hasUnsavedWork = hasFieldValues || templateChanged || printing || hasConnectedPrinter;
    if (!hasUnsavedWork) return;

    function handleBeforeUnload(e: BeforeUnloadEvent) {
      e.preventDefault();
      e.returnValue = '';
    }

    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [fields, template, selectedTemplateId, printing, printers]);

  function showToast(msg: string, type: ToastType = 'info') {
    const id = ++toastIdRef.current;
    setToasts((prev) => [...prev, { id, msg, type }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3500);
  }

  function addField() {
    setFields((prev) => {
      const existingIds = new Set(prev.map((f) => f.id));
      const label = `Field ${prev.length + 1}`;
      const id = slugifyId(label, existingIds);
      const key = `field-${fieldKeyRef.current++}`;
      return [...prev, { key, id, label, value: '' }];
    });
  }

  function removeField(key: string) {
    setFields((prev) => prev.filter((f) => f.key !== key));
  }

  function updateField(key: string, patch: Partial<Pick<FieldDef, 'id' | 'label' | 'value'>>) {
    setFields((prev) => prev.map((f) => (f.key === key ? { ...f, ...patch } : f)));
  }

  function insertToken(id: string) {
    const token = `{{${id}}}`;
    const el = templateRef.current;
    if (!el) {
      setTemplate((prev) => prev + token);
      return;
    }
    const start = el.selectionStart ?? template.length;
    const end = el.selectionEnd ?? start;
    const next = template.slice(0, start) + token + template.slice(end);
    setTemplate(next);
    requestAnimationFrame(() => {
      el.focus();
      const pos = start + token.length;
      el.setSelectionRange(pos, pos);
    });
  }

  async function doPrint() {
    if (!activePrinter || !activePrinter.device.gatt?.connected) {
      showToast('Please connect and select a printer first.', 'error');
      return;
    }
    if (printing) return;

    if (compiled.missingFields.length > 0) {
      showToast(`Template references undefined field(s): ${compiled.missingFields.join(', ')}`, 'warn');
    }
    if (compiled.unknownFilters.length > 0) {
      showToast(`Unknown filter(s) ignored: ${compiled.unknownFilters.join(', ')}`, 'warn');
    }

    const printerName = activePrinter.name;
    const characteristic = activePrinter.characteristic;
    const tsplData = sanitizeXpmlForPrint(compiled.output);
    const bytes = new TextEncoder().encode(tsplData);

    const total = copies;
    let remaining = total;

    setPrinting(true);
    const controller = new AbortController();
    printAbortRef.current = controller;

    try {
      while (remaining > 0) {
        if (controller.signal.aborted) throw new DOMException('Print cancelled', 'AbortError');

        setProgress(0);
        setStatus({ msg: `Printing to ${printerName} — ${remaining} ${remaining === 1 ? 'copy' : 'copies'} remaining...`, type: 'busy' });

        await sendViaBluetooth(characteristic, bytes, 'auto', {
          chunkSize: 20,
          chunkDelay: 20,
          onProgress: (pct) => setProgress(pct),
          signal: controller.signal
        });

        remaining -= 1;
        setCopies(remaining > 0 ? remaining : 1);
      }

      setStatus({ msg: `✔ Print job complete! (${total} ${total === 1 ? 'copy' : 'copies'} sent)`, type: 'ok' });
      showToast(`Printed ${total} ${total === 1 ? 'copy' : 'copies'} successfully!`, 'success');
      setProgress(100);
      setTimeout(() => setProgress(null), 2000);
    } catch (err) {
      const error = err as Error & { name?: string };
      if (error.name === 'AbortError') {
        setCopies(Math.max(1, remaining));
        setStatus({ msg: `Print cancelled — ${remaining} ${remaining === 1 ? 'copy' : 'copies'} left to send.`, type: 'warn' });
        showToast('Print job cancelled', 'warn');
      } else {
        showToast('Print error: ' + error.message, 'error');
        setStatus({ msg: 'Print failed: ' + error.message, type: 'err' });
      }
      setProgress(null);
    } finally {
      setPrinting(false);
      printAbortRef.current = null;
    }
  }

  function cancelPrint() {
    printAbortRef.current?.abort();
  }

  async function copyXpml() {
    if (!compiled.output.trim()) {
      showToast('No XPML generated yet.', 'warn');
      return;
    }
    try {
      await navigator.clipboard.writeText(compiled.output);
      showToast('XPML copied to clipboard!', 'success');
    } catch {
      showToast('Could not copy — please select and copy manually.', 'error');
    }
  }

  const dotClass = printers.length > 0 ? styles.btDotConnected : connecting ? styles.btDotConnecting : '';
  const statusClass =
    status.type === 'ok'
      ? styles.statusBarMsgOk
      : status.type === 'err'
        ? styles.statusBarMsgErr
        : status.type === 'busy'
          ? styles.statusBarMsgBusy
          : status.type === 'warn'
            ? styles.statusBarMsgWarn
            : '';

  const inputClass = (val: string) => `${styles.formInput} ${val.trim() ? styles.formInputHasValue : ''}`;

  return (
    <div className={styles.page}>
      <header className={styles.appHeader}>
        <div className={styles.brand}>
          <div className={styles.brandIcon}>🎫</div>
          <div>
            <h1>Custom QR Badge Print</h1>
            <p>Dynamic field label generator · XP-Q600 / 4Barcode TSPL</p>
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
            <span>{connLabel}</span>
          </div>
        </div>
      </header>

      <div className={styles.workspace}>
        <div className={`${styles.card} ${styles.cardConnection}`}>
          <div className={styles.cardHeader}>
            <div className={`${styles.cardHeaderIcon} ${styles.cardHeaderIconGreen}`}>🔗</div>
            <div>
              <h2>Printer Connection</h2>
              <p>Connect one or more 4Barcode / OFFNOVA TSPL printers</p>
            </div>
          </div>

          <button className={`${styles.btn} ${styles.btnPrimary} ${styles.btnFull}`} onClick={connectNewPrinter} disabled={connecting}>
            {connecting ? '⏳ Scanning...' : '🔵 + Connect 4Barcode Printer'}
          </button>

          <div className={styles.printerList}>
            {printers.length === 0 && <p className={styles.emptyHint}>No printers connected yet. Only 4Barcode / OFFNOVA TSPL printers will show in the scan.</p>}
            {printers.map((p) => (
              <div key={p.id} className={`${styles.printerRow} ${p.id === activePrinterId ? styles.printerRowActive : ''}`}>
                <span className={styles.printerDot} />
                <span className={styles.printerName}>{p.name}</span>
                {p.id === activePrinterId ? (
                  <span className={styles.printerActiveBadge}>Active</span>
                ) : (
                  <button className={styles.printerSetActiveBtn} onClick={() => setActivePrinterId(p.id)}>
                    Use
                  </button>
                )}
                <button className={styles.printerRemoveBtn} onClick={() => disconnectPrinter(p.id)} title="Disconnect">
                  ✕
                </button>
              </div>
            ))}
          </div>

          <div className={styles.actionPanel} style={{ marginTop: 16 }}>
            <div className={styles.formGroup}>
              <label className={styles.formLabel}>Copies</label>
              <div className={styles.qtyRow}>
                <button
                  className={styles.qtyBtn}
                  onClick={() => setCopies((c) => Math.max(1, c - 1))}
                  disabled={copies <= 1 || printing}
                  aria-label="Decrease copies"
                >
                  −
                </button>
                <input
                  className={`${styles.formInput} ${styles.qtyInput}`}
                  type="number"
                  min={1}
                  max={99}
                  value={copies}
                  disabled={printing}
                  onChange={(e) => setCopies(Math.min(99, Math.max(1, parseInt(e.target.value, 10) || 1)))}
                />
                <button
                  className={styles.qtyBtn}
                  onClick={() => setCopies((c) => Math.min(99, c + 1))}
                  disabled={copies >= 99 || printing}
                  aria-label="Increase copies"
                >
                  +
                </button>
              </div>
            </div>

            <div className={styles.printRow}>
              <button className={`${styles.btn} ${styles.btnSuccess}`} onClick={doPrint} disabled={!isConnected || printing}>
                {printing ? `⏳ Printing... (${copies} left)` : '🖨️ Print Label'}
              </button>
              {printing && (
                <button className={`${styles.btn} ${styles.btnDanger} ${styles.btnSm}`} onClick={cancelPrint}>
                  ✕ Cancel
                </button>
              )}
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

        <div className={`${styles.card} ${styles.cardFields}`}>
          <div className={styles.cardHeader}>
            <div className={styles.cardHeaderIcon}>📝</div>
            <div>
              <h2>Dynamic Fields</h2>
              <p>Add text fields, then reference their id as {'{{'}id{'}}'} in the template</p>
            </div>
          </div>

          <div className={styles.fieldsList}>
            {fields.map((f) => {
              const idError = !FIELD_ID_PATTERN.test(f.id) ? 'Invalid id — letters, numbers, _ only' : idCounts[f.id] > 1 ? 'Duplicate id' : null;
              return (
                <div key={f.key} className={styles.fieldRow}>
                  <div className={styles.fieldRowTop}>
                    <input
                      className={inputClass(f.label)}
                      type="text"
                      placeholder="Label (e.g. Full Name)"
                      value={f.label}
                      onChange={(e) => updateField(f.key, { label: e.target.value })}
                    />
                    <input
                      className={`${styles.formInput} ${styles.fieldIdInput} ${idError ? styles.fieldIdInputError : ''}`}
                      type="text"
                      placeholder="field_id"
                      value={f.id}
                      onChange={(e) => updateField(f.key, { id: e.target.value.replace(/\s+/g, '_') })}
                      title="Used as {{this_id}} inside the template"
                    />
                    <button className={styles.fieldRemoveBtn} onClick={() => removeField(f.key)} title="Remove field" aria-label="Remove field">
                      ✕
                    </button>
                  </div>
                  <div className={styles.fieldRowBottom}>
                    <input
                      className={inputClass(f.value)}
                      type="text"
                      placeholder={`Value for {{${f.id}}}`}
                      value={f.value}
                      onChange={(e) => updateField(f.key, { value: e.target.value })}
                    />
                    <button className={styles.tokenInsertBtn} onClick={() => insertToken(f.id)} title="Insert {{ }} token into template">
                      {'{{ }}'} Insert
                    </button>
                  </div>
                  {idError && <span className={styles.fieldIdError}>{idError}</span>}
                </div>
              );
            })}
          </div>

          <button className={styles.addFieldBtn} onClick={addField}>
            + Add Text Field
          </button>
        </div>

        <div className={`${styles.card} ${styles.cardTemplate}`}>
          <div className={styles.cardHeader}>
            <div className={`${styles.cardHeaderIcon} ${styles.cardHeaderIconBlue}`}>🧩</div>
            <div>
              <h2>XPML Template</h2>
              <p>Edit the raw TSPL/XPML script — insert field tokens above</p>
            </div>
          </div>

          <div className={`${styles.formGroup} ${styles.templatePresetRow}`}>
            <label className={styles.formLabel}>Template Preset</label>
            <select className={styles.formSelect} value={selectedTemplateId} onChange={(e) => applyTemplatePreset(e.target.value)}>
              {TEMPLATE_PRESETS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <span className={styles.fieldIdError} style={{ color: 'var(--text-dim)' }}>
              {TEMPLATE_PRESETS.find((p) => p.id === selectedTemplateId)?.description}
            </span>
          </div>

          <textarea ref={templateRef} className={styles.templateTextarea} value={template} onChange={(e) => setTemplate(e.target.value)} spellCheck={false} />

          {compiled.missingFields.length > 0 && (
            <div className={styles.warningBanner}>⚠️ Undefined field(s) referenced in template: {compiled.missingFields.join(', ')}</div>
          )}
          {compiled.unknownFilters.length > 0 && (
            <div className={styles.warningBanner}>
              ⚠️ Unknown filter(s) — passed through unchanged, no truncation/formatting applied: {compiled.unknownFilters.join(', ')}
            </div>
          )}

          <div className={styles.filterLegend}>
            <span className={styles.filterLegendLabel}>Pipeline filters:</span>
            {AVAILABLE_FILTERS.map((name) => (
              <code key={name} className={styles.filterChip}>
                {name}
              </code>
            ))}
          </div>

          <div className={styles.xpmlActions}>
            <button className={`${styles.btn} ${styles.btnGhost} ${styles.btnSm}`} onClick={copyXpml}>
              📋 Copy XPML
            </button>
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
