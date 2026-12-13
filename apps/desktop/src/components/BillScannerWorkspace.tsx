import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Camera,
  FileText,
  ImagePlus,
  Plus,
  RefreshCw,
  ScanLine,
  Trash2,
} from 'lucide-react';
import { calculateInvoice, OwnerUnitPriceSchema, type InvoiceCalculationResult } from '@voxinvoice/shared';
import { apiRequest, ApiClientError, getAccessToken, getBackendBaseUrl } from '../api/client';
import { CloudProcessingNotice, useCloudProcessing } from './CloudProcessingNotice';
import { BillCamera } from './BillCamera';
import { issueReviewedInvoice } from '../utils/issue-invoice';

interface ScannedItemRow {
  id: string;
  productName: string;
  quantity: string;
  unit: string;
  unitPrice: string;
  gstRatePercent: string;
  sourceHsn?: string;
  sourceLineTotal?: string;
  product?: CatalogProduct;
  candidates?: CatalogProduct[];
  lookupError?: string;
}

interface CatalogProduct {
  id: string;
  name: string;
  sku: string;
  hsnCode: string;
  unit: string;
  unitPrice: string;
  gstRatePercent: string;
}

interface ProductMatch {
  matchedProduct: CatalogProduct | null;
  candidates: CatalogProduct[];
}

function applyProduct(row: ScannedItemRow, product: CatalogProduct, replaceValues = false): ScannedItemRow {
  return {
    ...row, product, productName: product.name,
    sourceHsn: replaceValues ? product.hsnCode : row.sourceHsn,
    unit: replaceValues ? product.unit : row.unit || product.unit,
    gstRatePercent: replaceValues ? product.gstRatePercent : row.gstRatePercent || product.gstRatePercent,
  };
}

function matchesCatalog(row: ScannedItemRow) {
  const product = row.product;
  return Boolean(product && (!row.sourceHsn || row.sourceHsn.trim() === product.hsnCode) && row.unit.trim().toLowerCase() === product.unit.toLowerCase() &&
    Number(row.gstRatePercent) === Number(product.gstRatePercent));
}

interface ScanResponse {
  warnings?: string[];
  stockSource?: string;
  englishCustomerName?: string;
  englishPlace?: string;
  sourceTotal?: string;
  sourceDate?: string;
  sourceSeller?: string;
  customerGstin?: string;
  provider: string;
  rawText: string;
  customerName: string;
  place: string;
  items: Array<{
    productName: string;
    quantity: string;
    unit: string;
    unitPrice: string;
    gstRatePercent: string;
    englishProductName?: string;
    hsnCode?: string;
    sourceLineTotal?: string;
    matchedProduct?: CatalogProduct | null;
    candidates?: CatalogProduct[];
  }>;
}

export function BillScannerWorkspace({
  onDraftSubmitted,
  previewMode = false,
}: {
  onDraftSubmitted: (notice: { message: string; error?: boolean }) => void;
  previewMode?: boolean;
}) {
  const [imageFile, setImageFile] = useState<File | null>(null);
  const cloud = useCloudProcessing();
  const [cameraOpen, setCameraOpen] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [creating, setCreating] = useState(false);
  const [provider, setProvider] = useState<string | null>(null);
  const [rawText, setRawText] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [place, setPlace] = useState('');
  const [items, setItems] = useState<ScannedItemRow[]>([]);
  const [reviewed, setReviewed] = useState('');
  const [writtenTotal, setWrittenTotal] = useState('');
  const reviewKey = JSON.stringify([customerName, place, items]);
  const reviewConfirmed = reviewed === reviewKey;
  const [error, setError] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [lookingUpRow, setLookingUpRow] = useState<string | null>(null);
  const [taxContext, setTaxContext] = useState<{ name: string; businessState: string; customerState: string; verified: boolean } | null>(null);

  useEffect(() => {
    const name = customerName.trim();
    if (!name) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const [business, result] = await Promise.all([
          apiRequest<{ stateCode: string }>('/api/v1/business/settings', { signal: controller.signal }),
          apiRequest<{ customers: Array<{ name: string; stateCode: string; status: string }> }>(`/api/v1/customers?q=${encodeURIComponent(name)}`, { signal: controller.signal }),
        ]);
        if (controller.signal.aborted) return;
        const exact = result.customers.filter(customer => customer.status === 'ACTIVE' && customer.name.toLowerCase() === name.toLowerCase());
        setTaxContext({ name, businessState: business.stateCode, customerState: exact.length === 1 ? exact[0]!.stateCode : business.stateCode, verified: exact.length === 1 });
      } catch {
        if (!controller.signal.aborted) setTaxContext(null);
      }
    }, 250);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [customerName]);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const scanAllowed = Boolean(cloud.notice && !cloud.isBlocked('scan') && (!cloud.notice.providers.scan || cloud.version));
  useEffect(() => () => { if (previewUrl) URL.revokeObjectURL(previewUrl); }, [previewUrl]);

  function handleFileSelect(file: File | null) {
    if (!file || scanning || creating) return;
    setReviewed('');
    setWrittenTotal('');
    setProvider(null);
    setRawText('');
    setCustomerName('');
    setPlace('');
    setItems([]);
    setError(null);
    setInfoMsg(null);
    setImageFile(file);
    cloud.setPublicMediaConfirmed(false);
    setPreviewUrl(file.type === 'application/pdf' ? null : URL.createObjectURL(file));
  }

  async function runScan(useOverrideText = false, file = imageFile, captured = false) {
    setReviewed('');
    setWrittenTotal('');
    setError(null);
    setInfoMsg(null);
    setScanning(true);

    try {
      const form = new FormData();
      if (useOverrideText) {
        form.append('overrideText', rawText);
      } else if (file) {
        form.append('image', file);
      } else {
        setError('Choose a bill image or PDF first.');
        setScanning(false);
        return;
      }

      const token = getAccessToken();
      const publicMediaNotice = useOverrideText || captured ? undefined : cloud.publicMediaVersion;
      if (publicMediaNotice) cloud.setPublicMediaConfirmed(false);
      const res = await fetch(`${getBackendBaseUrl()}/api/v1/bills/scan`, {
        method: 'POST',
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(!useOverrideText && cloud.version ? { 'X-Cloud-Notice': cloud.version } : {}),
          ...(publicMediaNotice ? { 'X-Gemini-Public-Media': publicMediaNotice } : {}),
        },
        body: form,
      });

      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { userMessage?: string };
        throw new Error(body.userMessage || `Scan failed (HTTP ${res.status})`);
      }

      const data = (await res.json()) as ScanResponse;
      setWrittenTotal(data.sourceTotal ?? '');
      setProvider(data.provider);
      setRawText(data.rawText);
      setCustomerName(data.customerName);
      setPlace(data.place);
      setItems(
        data.items.map((it) => {
          const row = {
          id: crypto.randomUUID(),
          productName: it.productName,
          quantity: it.quantity,
          unit: it.unit,
          unitPrice: it.unitPrice,
          gstRatePercent: it.gstRatePercent,
          sourceHsn: it.hsnCode,
          sourceLineTotal: it.sourceLineTotal,
          candidates: it.candidates,
          };
          return it.matchedProduct ? applyProduct(row, it.matchedProduct) : row;
        }),
      );

      if (data.provider === 'ocr-empty' || (data.items.length === 0 && !data.customerName)) {
        setInfoMsg(
          [data.provider.startsWith('tesseract') && 'Local OCR works best on printed text.',
            'No legible bill details were found. Try a sharp, upright photo, or enter the details using Re-parse text.'].filter(Boolean).join(' '),
        );
      } else {
        const extracted = [
          data.englishCustomerName && `English name suggestion: ${data.englishCustomerName}`,
          data.englishPlace && `English place suggestion: ${data.englishPlace}`,
          data.customerGstin && `Source GSTIN: ${data.customerGstin}`,
          data.sourceSeller && `Seller text to verify: ${data.sourceSeller}`,
          data.sourceDate && `Date written on bill: ${data.sourceDate}`,
          data.sourceTotal && `Source total: INR ${data.sourceTotal}`,
          ...data.items.filter(item => item.englishProductName || item.hsnCode || item.sourceLineTotal).map(item =>
            [item.productName, item.englishProductName, item.hsnCode && `HSN ${item.hsnCode}`, item.sourceLineTotal && `line total ${item.sourceLineTotal}`].filter(Boolean).join(' · ')),
        ].filter(Boolean);
        setInfoMsg([...(data.warnings ?? []), data.stockSource && `Stock checked in ${data.stockSource}.`, 'Confirm each stock item and its HSN, and review any differences between the bill and the catalog.', ...extracted].filter(Boolean).join(' | '));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to scan bill image.');
    } finally {
      setScanning(false);
    }
  }

  function addEmptyRow() {
    setItems((prev) => [
      ...prev,
      {
        id: crypto.randomUUID(),
        productName: '',
        quantity: '1',
        unit: '',
        unitPrice: '',
        gstRatePercent: '',
      },
    ]);
  }

  function updateRow(id: string, patch: Partial<ScannedItemRow>) {
    setItems((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  }

  function removeRow(id: string) {
    setItems((prev) => prev.filter((r) => r.id !== id));
  }

  async function lookupProduct(row: ScannedItemRow) {
    setLookingUpRow(row.id);
    updateRow(row.id, { lookupError: undefined });
    const updateMatch = (update: (item: ScannedItemRow) => ScannedItemRow) => {
      setItems(current => current.map(item => item.id === row.id &&
        item.productName === row.productName && item.sourceHsn === row.sourceHsn ? update(item) : item));
    };
    try {
      const result = await apiRequest<ProductMatch>('/api/v1/bills/match-product', {
        method: 'POST', body: JSON.stringify({ productName: row.productName, hsnCode: row.sourceHsn }),
      });
      updateMatch(item => {
        const next = { ...item, candidates: result.candidates, product: undefined,
          lookupError: result.candidates.length ? undefined : 'No stock item with a configured HSN matched. Check the product name, SKU or HSN.' };
        return result.matchedProduct ? applyProduct(next, result.matchedProduct) : next;
      });
    } catch (error) {
      updateMatch(item => ({ ...item, lookupError: error instanceof ApiClientError ? error.payload.userMessage
        : error instanceof Error ? error.message : 'Stock lookup failed.' }));
    } finally { setLookingUpRow(null); }
  }

  const validItems = useMemo(
    () =>
      items.filter(
        (it) =>
          it.productName.trim().length > 0 &&
          it.unit.trim().length > 0 &&
          /^\d+(\.\d+)?$/.test(it.quantity) &&
          Number(it.quantity) > 0 &&
          OwnerUnitPriceSchema.safeParse(it.unitPrice).success &&
          /^\d+(\.\d+)?$/.test(it.gstRatePercent) && matchesCatalog(it),
      ),
    [items],
  );

  const previewCalc: InvoiceCalculationResult | null = useMemo(() => {
    if (!taxContext || taxContext.name !== customerName.trim() || validItems.length === 0 || validItems.length !== items.length) return null;
    try {
      return calculateInvoice({
        businessStateCode: taxContext.businessState,
        customerStateCode: taxContext.customerState,
        items: validItems.map((it) => ({
          productId: it.product!.id,
          sku: it.product!.sku,
          productName: it.productName.trim(),
          hsnCode: it.product!.hsnCode,
          unit: it.unit.trim() || 'kg',
          quantity: it.quantity,
          unitPrice: it.unitPrice,
          gstRatePercent: it.gstRatePercent,
        })),
        roundToNearestRupee: true,
      });
    } catch {
      return null;
    }
  }, [taxContext, customerName, validItems, items.length]);

  async function handleCreateDraft() {
    if (!reviewConfirmed || !previewCalc) return;
    if (!customerName.trim() || validItems.length === 0 || validItems.length !== items.length) {
      setError('Confirm a catalog product and HSN for every item, resolve any catalog differences, and complete the customer and quantities.');
      return;
    }
    setError(null);
    setCreating(true);
    try {
      const { draft, buyerVerified } = await apiRequest<{ buyerVerified: boolean; draft: { id: string; version: number; contentHash: string } }>('/api/v1/bills/create-invoice', {
        method: 'POST',
        body: JSON.stringify({
          customerName: customerName.trim(),
          place: place.trim(),
          items: validItems.map((it) => ({
            productName: it.productName.trim(),
            productId: it.product!.id,
            hsnCode: it.product!.hsnCode,
            quantity: it.quantity,
            unit: it.unit.trim() || 'kg',
            unitPrice: it.unitPrice,
            gstRatePercent: it.gstRatePercent,
          })),
        }),
      });
      onDraftSubmitted(previewMode || !buyerVerified ? { message: buyerVerified ? 'Invoice draft saved.' : 'Invoice draft saved. Add the buyer billing details in All Invoices before issuing.' } : await issueReviewedInvoice(draft));
    } catch (err) {
      setError(err instanceof ApiClientError ? err.payload.userMessage : 'Could not save the reviewed bill.');
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="space-y-6 max-w-5xl">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="vox-section-title text-black">Handwritten Bill Scanner</h2>
          <p className="text-sm text-[#555555] mt-1">
            Scan a bill and compare the buyer, quantities, prices and stock codes with the original before issuing.
          </p>
        </div>
        {provider && (
          <span className="text-xs font-medium bg-white border border-[#eeeeee] rounded-full px-3 py-1 text-[#555555]">
            Extractor: {provider}
          </span>
        )}
      </div>

      {error && (
        <div className="rounded-lg bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-800 flex items-center gap-2.5">
          <AlertCircle className="w-4 h-4 shrink-0 text-red-600" />
          <span>{error}</span>
        </div>
      )}

      {infoMsg && (
        <div className="rounded-lg bg-[#F9F9F9] border border-[#eeeeee] px-4 py-3 text-sm text-black">
          {infoMsg}
        </div>
      )}


      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left: Image Upload + OCR Text */}
        <div className="min-w-0 lg:col-span-5 bg-white border border-[#eeeeee] rounded-2xl p-4 sm:p-5 space-y-4">
          <div>
            <label htmlFor="bill-image-input" className="block text-xs font-semibold text-[#555555] mb-2">
              Bill image or PDF
            </label>
            <input
              id="bill-image-input"
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,application/pdf,.pdf"
              onChange={(e) => handleFileSelect(e.target.files?.[0] ?? null)}
              className="sr-only"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                handleFileSelect(e.dataTransfer.files?.[0] ?? null);
              }}
              className="w-full rounded-xl border border-dashed border-input hover:border-ring bg-muted/40 p-4 flex flex-col items-center justify-center gap-2 text-center cursor-pointer transition-colors min-h-[160px]"
            >
              {previewUrl ? (
                <img
                  src={previewUrl}
                  alt="Uploaded handwritten bill preview"
                  className="max-h-52 rounded-lg object-contain"
                />
              ) : (
                <>
                  <ImagePlus className="w-7 h-7 text-black" aria-hidden="true" />
                  <span className="text-xs font-medium text-black">
                    {imageFile?.name ?? 'Choose or drop a bill image or PDF'}
                  </span>
                  <span className="text-[11px] text-[#555555]">PNG, JPG, WebP, or PDF (up to 5 pages)</span>
                </>
              )}
            </button>
          </div>

          {cameraOpen ? <BillCamera onClose={() => setCameraOpen(false)} onCapture={file => {
            setCameraOpen(false);
            handleFileSelect(file);
            if (scanAllowed) void runScan(false, file, true);
          }} /> : <button type="button" disabled={scanning || creating}
            onClick={() => setCameraOpen(true)}
            className="flex min-h-11 w-full items-center justify-center gap-2 rounded-lg border border-border px-4 text-sm font-semibold hover:bg-muted">
            <Camera size={17} aria-hidden="true" /> Open bill camera
          </button>}
          <button
            type="button"
            disabled={!imageFile || scanning || !scanAllowed}
            onClick={() => void runScan(false)}
            className="w-full rounded-md bg-black hover:bg-[#1d1d1d] disabled:opacity-40 px-4 py-2.5 text-sm font-semibold text-white flex items-center justify-center gap-2 cursor-pointer disabled:cursor-not-allowed transition-colors"
          >
            {scanning ? <RefreshCw className="w-4 h-4 animate-spin" /> : <ScanLine className="w-4 h-4" />}
            {scanning ? 'Reading bill…' : 'Scan bill image or PDF'}
          </button>
          <CloudProcessingNotice cloud={cloud} uses={['scan']} disabled={scanning} />

          <div className="space-y-2 pt-2 border-t border-[#eeeeee]">
            <div className="flex items-center justify-between">
              <label htmlFor="bill-raw-text" className="text-xs font-semibold text-[#555555]">
                Extracted / editable bill text
              </label>
              <button
                type="button"
                disabled={!rawText.trim() || scanning}
                onClick={() => void runScan(true)}
                className="text-xs text-black hover:underline disabled:opacity-40 cursor-pointer"
              >
                Re-parse text
              </button>
            </div>
            <textarea
              id="bill-raw-text"
              rows={5}
              value={rawText}
              onChange={(e) => setRawText(e.target.value)}
              placeholder="Paste the bill text"
              className="w-full rounded-xl bg-[#F9F9F9] border border-[#eeeeee] p-3 text-xs text-black placeholder:text-[#555555]/40 focus-visible:outline-2 focus-visible:outline-black"
            />
          </div>
        </div>

        {/* Structured bill fields and GST preview */}
        <div className="min-w-0 lg:col-span-7 bg-white border border-[#eeeeee] rounded-2xl p-4 sm:p-5 space-y-5 @container">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="bill-customer-name" className="block text-xs font-semibold text-[#555555] mb-1.5">
                Person / Customer name
              </label>
              <input
                id="bill-customer-name"
                type="text"
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder="Customer name"
                className="w-full rounded-xl bg-[#F9F9F9] border border-[#eeeeee] px-3.5 py-2 text-sm text-black focus-visible:outline-2 focus-visible:outline-black"
              />
            </div>
            <div>
              <label htmlFor="bill-place" className="block text-xs font-semibold text-[#555555] mb-1.5">
                Place / City
              </label>
              <input
                id="bill-place"
                type="text"
                value={place}
                onChange={(e) => setPlace(e.target.value)}
                placeholder="Place of supply"
                className="w-full rounded-xl bg-[#F9F9F9] border border-[#eeeeee] px-3.5 py-2 text-sm text-black focus-visible:outline-2 focus-visible:outline-black"
              />
            </div>
          </div>

          {/* Line Items Editor */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[#555555]">Products, quantity &amp; price</span>
              <button
                type="button"
                onClick={addEmptyRow}
                className="inline-flex items-center gap-1 text-xs font-medium text-black hover:underline cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Add item
              </button>
            </div>

            {items.length === 0 ? (
              <div className="rounded-xl bg-[#F9F9F9] border border-[#eeeeee] p-6 text-center text-xs text-[#555555]">
                Scan a bill image or click &ldquo;Add item&rdquo; to enter products.
              </div>
            ) : (
              <div className="space-y-2">
                {items.map((row) => (
                  <div
                    key={row.id}
                    className="grid grid-cols-2 gap-2 items-end bg-[#F9F9F9] border border-[#eeeeee] rounded-xl p-2.5 @min-[34rem]:grid-cols-12"
                  >
                    <label className="col-span-2 min-w-0 space-y-1 text-xs @min-[34rem]:col-span-3">
                      <span>Product name</span>
                      <input type="text" value={row.productName}
                        onChange={event => updateRow(row.id, { productName: event.target.value, product: undefined, candidates: [], lookupError: undefined })}
                        className="w-full min-w-0 rounded-lg bg-white border border-[#eeeeee] px-2 py-2 text-sm text-black" />
                    </label>
                    {([
                      ['quantity', 'Quantity', 'decimal'],
                      ['unit', 'Unit', 'text'],
                      ['unitPrice', 'Unit price', 'decimal'],
                      ['gstRatePercent', 'GST %', 'decimal'],
                    ] as const).map(([field, label, inputMode]) => (
                      <label key={field} className="min-w-0 space-y-1 text-xs @min-[34rem]:col-span-2">
                        <span>{label}</span>
                        <input type="text" inputMode={inputMode} value={row[field]}
                          onChange={event => updateRow(row.id, { [field]: event.target.value })}
                          className="w-full min-w-0 rounded-lg bg-white border border-[#eeeeee] px-2 py-2 text-sm text-black tabular-nums" />
                      </label>
                    ))}
                    <button
                      type="button"
                      onClick={() => removeRow(row.id)}
                      aria-label="Remove item"
                      className="col-span-2 flex min-h-11 items-center gap-2 justify-end text-[#555555] hover:text-red-300 cursor-pointer @min-[34rem]:col-span-1 @min-[34rem]:justify-center"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span className="text-xs @min-[34rem]:hidden">Remove item</span>
                    </button>
                    <div className="col-span-full flex min-w-0 flex-wrap items-center gap-2 text-xs">
                      <input aria-label="HSN from bill" placeholder="HSN from bill" inputMode="numeric" maxLength={8}
                        value={row.sourceHsn ?? ''} onChange={event => updateRow(row.id, { sourceHsn: event.target.value, product: undefined, candidates: [], lookupError: undefined })}
                        className="w-36 max-w-full rounded-lg border border-border bg-background px-2 py-2 text-foreground" />
                      <button type="button" className="min-h-11 underline text-foreground" disabled={lookingUpRow !== null || (!row.productName.trim() && !row.sourceHsn)}
                        onClick={() => void lookupProduct(row)}>{lookingUpRow === row.id ? 'Looking up stock…' : 'Look up stock & HSN'}</button>
                      {row.lookupError && <span role="alert" className="basis-full text-destructive">{row.lookupError}</span>}
                      {row.product && <span className="text-muted-foreground">Verified HSN {row.product.hsnCode} · {row.product.sku}</span>}
                      {row.sourceLineTotal && <span className="text-muted-foreground">Written line amount ₹{row.sourceLineTotal}</span>}
                      {row.sourceLineTotal && row.quantity && row.unitPrice &&
                        Math.abs(Number(row.sourceLineTotal) - Number(row.quantity) * Number(row.unitPrice)) > 0.01 && (
                        <span className="basis-full text-amber-700 dark:text-amber-300">Check this line against the written amount of ₹{row.sourceLineTotal}.</span>
                      )}
                      {!row.product && Boolean(row.candidates?.length) && <select aria-label="Confirm stock item" value=""
                        className="max-w-full rounded-lg border border-border bg-background px-2 py-1 text-foreground"
                        onChange={event => {
                          const product = row.candidates?.find(candidate => candidate.id === event.target.value);
                          if (product) setItems(current => current.map(item => item.id === row.id ? applyProduct(item, product) : item));
                        }}>
                        <option value="">Confirm stock item</option>
                        {row.candidates?.map(product => <option key={product.id} value={product.id}>{product.name} · {product.sku} · HSN {product.hsnCode}</option>)}
                      </select>}
                      {row.product && !matchesCatalog(row) && <span className="basis-full text-muted-foreground">
                        TallyPrime stock details ({row.product.unit} · HSN {row.product.hsnCode} · GST {row.product.gstRatePercent}%).
                        <button type="button" className="ml-1 underline text-foreground"
                          onClick={() => setItems(current => current.map(item => item.id === row.id && item.product ? applyProduct(item, item.product, true) : item))}>Use TallyPrime stock details</button>
                      </span>}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {writtenTotal && <p className="rounded-lg border border-border px-3 py-2 text-sm">Total written on bill <strong>₹{writtenTotal}</strong></p>}
          {previewCalc && !taxContext?.verified && <p className="text-sm text-muted-foreground">
            New or unverified buyer. Tax is estimated using your business state. Complete the buyer’s billing details before issuing.
          </p>}
          {/* Deterministic CGST + SGST Summary */}
          {previewCalc && (
            <div className="rounded-xl bg-[#F9F9F9] border border-[#eeeeee] p-4 space-y-2 text-sm tabular-nums">
              <div className="flex justify-between text-[#555555]">
                <span>Taxable subtotal</span>
                <span>₹{previewCalc.taxableSubtotal}</span>
              </div>
              {previewCalc.supplyType === 'INTRA_STATE' ? <>
              <div className="flex justify-between text-[#555555]">
                <span>CGST</span>
                <span>₹{previewCalc.cgstTotal}</span>
              </div>
              <div className="flex justify-between text-[#555555]">
                <span>SGST</span>
                <span>₹{previewCalc.sgstTotal}</span>
              </div>
              </> : <div className="flex justify-between text-[#555555]"><span>IGST</span><span>₹{previewCalc.igstTotal}</span></div>}
              <div className="flex justify-between text-[#555555]">
                <span>Rounding</span>
                <span>₹{previewCalc.roundingAdjustment}</span>
              </div>
              <div className="border-t border-[#eeeeee] pt-2.5 flex justify-between text-base font-bold text-black">
                <span>Total with tax</span>
                <span className="text-black">₹{previewCalc.grandTotal}</span>
              </div>
            </div>
          )}

          {previewCalc && <div className="space-y-2 text-sm">
            {writtenTotal && Number(writtenTotal) !== Number(previewCalc.grandTotal) && (
              <p className="text-amber-700 dark:text-amber-300">The scanned total is ₹{writtenTotal}. The invoice total is ₹{previewCalc.grandTotal}. Check the original bill and GST.</p>
            )}
            <label className="flex items-start gap-2">
              <input type="checkbox" checked={reviewConfirmed} onChange={event => setReviewed(event.target.checked ? reviewKey : '')} />
              I checked the buyer, items, quantities and prices against the original bill.
            </label>
          </div>}
          <button
            type="button"
            disabled={creating || scanning || !previewCalc || !reviewConfirmed}
            onClick={() => void handleCreateDraft()}
            className="w-full rounded-md bg-black hover:bg-[#1d1d1d] disabled:opacity-40 px-4 py-3 text-sm font-semibold text-white flex items-center justify-center gap-2 cursor-pointer disabled:cursor-not-allowed transition-colors"
          >
            {creating ? <RefreshCw className="w-4 h-4 animate-spin" /> : <FileText className="w-4 h-4" />}
            {creating ? 'Saving…' : previewMode || !taxContext?.verified ? 'Save invoice draft' : 'Issue invoice'}
          </button>
        </div>
      </div>
    </div>
  );
}
