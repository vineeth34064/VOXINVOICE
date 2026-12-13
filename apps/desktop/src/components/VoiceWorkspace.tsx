import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertCircle,
  Calculator,
  CheckCircle2,
  Info,
  Keyboard,
  Mic,
  MicOff,
  RefreshCw,
  Send,
  Shield,
  Volume2,
} from 'lucide-react';
import { calculateInvoice, OwnerUnitPriceSchema, type BuyerBillingDetails, type InvoiceCalculationResult } from '@voxinvoice/shared';
import { apiRequest, ApiClientError } from '../api/client';
import { encodeBlobToWav16kMono } from '../utils/wav-encoder';
import { issueReviewedInvoice } from '../utils/issue-invoice';
import { Badge } from './ui/badge';
import { Button } from './ui/button';
import { Card, CardContent, CardHeader, CardTitle } from './ui/card';
import { Input } from './ui/input';
import { AcousticPulse, KineticCurrency, KineticText } from './ui/kinetic-text';
import { Tabs, TabsList, TabsTrigger } from './ui/tabs';
import { Skeleton } from './ui/skeleton';
import { VoicePulseLottie } from './ui/lottie-badges';
import {
  useDebouncedValue,
  useKeyboardShortcuts,
  useLocalStorageState,
  useThrottleCallback,
} from '../hooks/useUxPatterns';

import { VoiceVisual } from './visuals/VoiceVisual';
import { CloudProcessingNotice, useCloudProcessing } from './CloudProcessingNotice';

// ── Types ─────────────────────────────────────────────────────────────────────

interface VoiceStockChoice {
  id: string;
  sku: string;
  name: string;
  description: string | null;
  unit: string;
  sellingPrice: string;
  hsnCode: string;
  gstRatePercent: string;
  stockOnHand?: string;
}

interface VoiceBuyer {
  id: string;
  name: string;
  state: string;
  stateCode: string;
  status: string;
  billingAddress?: string;
  gstin?: string | null;
  canCompleteBuyer?: boolean;
}

interface InterpretationResponse {
  stockSource?: string;
  pricing?: 'catalog' | 'owner';
  extracted: {
    intent: string;
    customer_name?: string;
    buyer_details?: Partial<BuyerBillingDetails>;
    items: Array<{ product_name: string; quantity?: string; unit?: string; unit_price?: string; price_needs_review?: boolean }>;
  };
  customerResolution: {
    status: 'RESOLVED' | 'AMBIGUOUS' | 'NEW_BUYER' | 'NOT_FOUND' | 'NOT_APPLICABLE';
    selected?: VoiceBuyer;
    candidates: Array<VoiceBuyer & { mobile: string | null }>;
  };
  itemResolutions: Array<{
    spokenName: string;
    canRemember?: boolean;
    quantity?: string;
    unit?: string;
    status: 'RESOLVED' | 'AMBIGUOUS' | 'NOT_FOUND' | 'MISSING_QUANTITY' | 'UNIT_MISMATCH';
    selected?: {
      id: string;
      sku: string;
      name: string;
      hsnCode: string;
      unit: string;
      sellingPrice: string;
      gstRatePercent: string;
      stockOnHand?: string;
    };
    candidates: VoiceStockChoice[];
  }>;
  clarificationsNeeded: string[];
}

type SttMode = 'backend' | 'manual';
type RecordingPurpose = 'invoice' | 'prices' | 'buyer' | 'mobile';

const digitWords = [
  ['zero', 'oh', 'ಸೊನ್ನೆ', 'ಶೂನ್ಯ', 'शून्य', 'जीरो', 'ज़ीरो'],
  ['one', 'ಒಂದು', 'ಒಂದ್', 'एक'], ['two', 'ಎರಡು', 'ಎರಡ್', 'दो'],
  ['three', 'ಮೂರು', 'ಮೂರ್', 'तीन'], ['four', 'ನಾಲ್ಕು', 'ನಾಲ್ಕ್', 'चार'],
  ['five', 'ಐದು', 'ಐದ್', 'पाँच', 'पांच'], ['six', 'ಆರು', 'ಆರ್', 'छह'],
  ['seven', 'ಏಳು', 'ಏಳ್', 'सात'], ['eight', 'ಎಂಟು', 'ಎಂಟ್', 'आठ'],
  ['nine', 'ಒಂಬತ್ತು', 'ಒಂಬತ್', 'नौ'],
];

function spokenMobileNumber(transcript: string): string {
  const digits = transcript.toLowerCase().normalize('NFC').replace(/[೦-೯०-९]/gu, digit =>
    String(digit.charCodeAt(0) - (digit >= '೦' ? '೦' : '०').charCodeAt(0)),
  );
  return (digits.match(/[0-9]+|[\p{L}\p{M}]+/gu) ?? [])
    .map(token => {
      if (/^[0-9]+$/u.test(token)) return token;
      const number = digitWords.findIndex(words => words.includes(token));
      return number < 0 ? '' : String(number);
    }).join('').replace(/^(?:91|0)(?=[0-9]{10}$)/u, '');
}

const emptyBuyerDetails = { billingAddress: '', state: '', gstin: '' };
const demoBuyerGstin = '29DEMO00000X1Z0';
const gstinPattern = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][A-Z0-9]Z[A-Z0-9]$/;

function buyerFormDetails(spoken?: Partial<BuyerBillingDetails>, buyer?: VoiceBuyer) {
  return {
    billingAddress: buyer?.billingAddress?.trim() || spoken?.billingAddress || '',
    state: buyer?.state?.trim() || spoken?.state || '',
    gstin: buyer?.gstin?.trim() || spoken?.gstin || '',
  };
}

function VoiceStockPicker({ id, row, selected, onChoose }: {
  id: string;
  row: InterpretationResponse['itemResolutions'][number];
  selected?: string;
  onChoose: (choice?: VoiceStockChoice) => void;
}) {
  const [query, setQuery] = useState('');
  const [additional, setAdditional] = useState<VoiceStockChoice[]>([]);
  const [searching, setSearching] = useState(false);
  const [message, setMessage] = useState('');
  const choices = [...row.candidates, ...additional.filter(choice => !row.candidates.some(candidate => candidate.id === choice.id))];

  async function search() {
    const term = query.trim();
    if (!term || searching) return;
    setSearching(true);
    setMessage('');
    try {
      const { products } = await apiRequest<{ products: Array<VoiceStockChoice & { stockQuantity?: string }> }>(`/api/v1/products?forInvoice=true&q=${encodeURIComponent(term)}`);
      setAdditional(current => {
        const chosen = current.find(item => item.id === selected);
        return [...products.map(product => ({ ...product, stockOnHand: product.stockQuantity })),
          ...(chosen && !products.some(product => product.id === chosen.id) ? [chosen] : [])];
      });
      if (!products.length) setMessage('No stock matches this search. Try a different name, SKU, or HSN.');
    } catch (error) {
      setMessage(error instanceof ApiClientError ? error.payload.userMessage : 'The stock search failed. Try again.');
    } finally { setSearching(false); }
  }

  return <div className="space-y-2">
    {choices.length > 0 ? <label htmlFor={id} className="block text-xs font-medium text-foreground">Choose stock item for “{row.spokenName}”</label>
      : <p className="text-xs font-medium text-foreground">Find the stock item for “{row.spokenName}”</p>}
    {row.status === 'UNIT_MISMATCH' && <p className="text-xs text-muted-foreground">Heard {row.quantity} {row.unit}. If you choose stock sold in another unit, confirm the quantity in that unit.</p>}
    {choices.length > 0 && <select id={id} value={selected ?? ''}
      className="block w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
      onChange={event => onChoose(choices.find(choice => choice.id === event.target.value))}>
      <option value="">Select a TallyPrime item</option>
      {choices.map(item => <option key={item.id} value={item.id}>{item.name} ({item.unit})</option>)}
    </select>}
    <form className="flex flex-wrap items-center gap-2" onSubmit={event => { event.preventDefault(); void search(); }}>
      <Input className="min-w-0 flex-1" aria-label={`Search stock for ${row.spokenName}`} value={query} maxLength={160}
        placeholder="Search by name, SKU or HSN" onChange={event => setQuery(event.target.value)} />
      <Button type="submit" size="sm" variant="outline" disabled={!query.trim() || searching}>{searching ? 'Searching…' : 'Search stock'}</Button>
    </form>
    {message && <p role="status" className="text-xs text-muted-foreground">{message}</p>}
  </div>;
}

function StatusPill({ mode }: { mode: SttMode }) {
  if (mode === 'backend') {
    return (
      <Badge variant="default">
        <Volume2 className="w-3 h-3" />
        Voice transcription
      </Badge>
    );
  }
  return (
    <Badge variant="info">
      <Keyboard className="w-3 h-3" />
      Text & dictation
    </Badge>
  );
}

export function VoiceWorkspace({
  onDraftCreated,
  canSaveVocabulary = false,
  canSetPrices = false,
  previewMode = false,
}: {
  onDraftCreated: (notice: { message: string; error?: boolean }) => void;
  canSaveVocabulary?: boolean;
  canSetPrices?: boolean;
  previewMode?: boolean;
}) {
  const [isRecording, setIsRecording] = useState(false);
  const [recordingPurpose, setRecordingPurpose] = useState<RecordingPurpose>('invoice');
  const [isFinalizingVoice, setIsFinalizingVoice] = useState(false);
  const [waveform, setWaveform] = useState<number[]>(Array(32).fill(8));
  const [transcript, setTranscript] = useState('');
  const [recordedInvoice, setRecordedInvoice] = useState(false);
  const cloud = useCloudProcessing();
  const cloudNoticeVersion = cloud.version;
  useEffect(() => {
    try { localStorage.removeItem('voxinvoice.voice.transcript'); } catch { /* Storage can be unavailable. */ }
  }, []);

  const [selectedLanguage, setSelectedLanguage] = useLocalStorageState<string | null>('voxinvoice.voice.language', null);
  const language = selectedLanguage ?? cloud.notice?.defaultSpeechLanguage ?? 'auto';
  const [interpreting, setInterpreting] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [draftBuyerName, setDraftBuyerName] = useState('');
  const [useNewBuyerName, setUseNewBuyerName] = useState(false);
  const [buyerDetails, setBuyerDetails] = useState(emptyBuyerDetails);
  const [reviewTranscript, setReviewTranscript] = useState(false);
  const [savingVocabulary, setSavingVocabulary] = useState(false);

  const debouncedTranscript = useDebouncedValue(transcript, 250);
  const transcriptValidationHint =
    debouncedTranscript.trim().length > 0 && debouncedTranscript.trim().length < 4
      ? 'Enter the customer, products, and quantities.'
      : null;
  const [error, setError] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [interpretation, setInterpretation] = useState<InterpretationResponse | null>(null);
  const [voicePreviewMs, setVoicePreviewMs] = useState<number | null>(null);
  const stoppedVoiceAt = useRef<number | null>(null);
  const interpretedBuyer = useRef<string | undefined>(undefined);
  const [mobileNumber, setMobileNumber] = useState('');
  const [mobileMatches, setMobileMatches] = useState<VoiceBuyer[]>([]);
  const [mobileMessage, setMobileMessage] = useState('');
  const [lookingUpMobile, setLookingUpMobile] = useState(false);
  const [mobileBuyer, setMobileBuyer] = useState<VoiceBuyer>();
  const [selectedCustomerId, setSelectedCustomerId] = useState<string | null>(null);
  const [selectedItems, setSelectedItems] = useState<
    Array<{
      sourceIndex: number;
      productId: string;
      sku: string;
      productName: string;
      hsnCode: string;
      unit: string;
      quantity: string;
      unitPrice: string;
      catalogUnitPrice: string;
      stockOnHand?: string;
      gstRatePercent: string;
      discountPercent?: string;
    }>
  >([]);
  // Local transcription with manual text entry as fallback.
  const [sttMode, setSttMode] = useState<SttMode>('backend');
  const [microphones, setMicrophones] = useState<MediaDeviceInfo[]>([]);
  const [microphoneId, setMicrophoneId] = useState('');
  const [isStartingMic, setIsStartingMic] = useState(false);
  const voiceBusy = isRecording || isStartingMic || isFinalizingVoice;

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const startingMicRef = useRef(false);
  const animFrameRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);

  const streamRef = useRef<MediaStream | null>(null);
  const interpretationRequest = useRef<AbortController | null>(null);
  const transcriptionRequest = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);
  const [actualBusinessState, setActualBusinessState] = useState<string | null>(null);
  const [buyerBillingStates, setBuyerBillingStates] = useState<Array<{ name: string; code: string }>>([]);
  useEffect(() => {
    const controller = new AbortController();
    void apiRequest<{ stateCode: string; buyerBillingStates?: Array<{ name: string; code: string }> }>('/api/v1/business/settings', { signal: controller.signal })
      .then(data => { setActualBusinessState(data.stateCode); setBuyerBillingStates(data.buyerBillingStates ?? []); })
      .catch(() => { if (!controller.signal.aborted) setError('Business settings could not be loaded. Refresh before calculating totals.'); });
    return () => controller.abort();
  }, []);

  const transcriptInputRef = useRef<HTMLTextAreaElement>(null);

  const updateMicrophones = useCallback(async () => {
    try {
      const inputs = (await navigator.mediaDevices.enumerateDevices())
        .filter(device => device.kind === 'audioinput' && device.deviceId && device.deviceId !== 'default' && device.deviceId !== 'communications');
      if (!mountedRef.current) return;
      setMicrophones(inputs);
      setMicrophoneId(selected => inputs.some(input => input.deviceId === selected) ? selected : '');
    } catch {
      // Recording can still use the system microphone when enumeration is unavailable.
    }
  }, []);

  const releaseAudio = useCallback(() => {
    if (animFrameRef.current !== null) cancelAnimationFrame(animFrameRef.current);
    animFrameRef.current = null;
    streamRef.current?.getTracks().forEach(track => track.stop());
    streamRef.current = null;
    if (audioCtxRef.current) void audioCtxRef.current.close().catch(() => undefined);
    audioCtxRef.current = null;
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    const handleDevicesChanged = () => { void updateMicrophones(); };
    navigator.mediaDevices?.addEventListener('devicechange', handleDevicesChanged);
    void updateMicrophones();
    return () => {
      mountedRef.current = false;
      navigator.mediaDevices?.removeEventListener('devicechange', handleDevicesChanged);
      interpretationRequest.current?.abort();
      transcriptionRequest.current?.abort();
      const recorder = mediaRecorderRef.current;
      if (recorder) {
        recorder.onstop = null;
        recorder.onerror = null;
        if (recorder.state !== 'inactive') recorder.stop();
      }
      mediaRecorderRef.current = null;
      releaseAudio();
    };
  }, [releaseAudio, updateMicrophones]);

  async function lookupMobile(value: string) {
    setMobileMatches([]);
    setMobileMessage('');
    setLookingUpMobile(true);
    try {
      const { customers, tooMany } = await apiRequest<{ customers: VoiceBuyer[]; tooMany: boolean }>('/api/v1/customers/by-mobile', {
        method: 'POST', body: JSON.stringify({ mobile: value }),
      });
      setMobileMatches(customers);
      setMobileMessage(tooMany ? 'Too many customers share this number. Use the buyer name instead.'
        : customers.length ? 'Select the customer to use on this invoice.' : 'No active customer in VoxInvoice has this number.');
    } catch (failure) {
      setMobileMessage(failure instanceof ApiClientError ? failure.payload.userMessage : 'Customer lookup failed. Try again.');
    } finally {
      setLookingUpMobile(false);
    }
  }

  function clearMobileBuyer() {
    if (!mobileBuyer) return;
    setMobileBuyer(undefined);
    setSelectedCustomerId(null);
    setInterpretation(null);
  }

  function chooseMobileBuyer(buyer: VoiceBuyer) {
    setMobileBuyer(buyer);
    setSelectedCustomerId(buyer.id);
    setUseNewBuyerName(false);
    setDraftBuyerName('');
    setBuyerDetails(buyerFormDetails(undefined, buyer));
    setMobileMatches([]);
    setMobileMessage('');
    setInterpretation(current => current?.extracted.intent === 'create_invoice' ? {
      ...current,
      extracted: { ...current.extracted, customer_name: buyer.name },
      customerResolution: { status: 'RESOLVED', selected: buyer, candidates: [] },
      clarificationsNeeded: current.clarificationsNeeded.filter(message => message !== 'Please specify the customer name.'),
    } : null);
  }

  const interpretCommand = useCallback(
    async (textOverride?: string, needsReview = false, spokenInvoice = recordedInvoice || sttMode === 'backend') => {
      const cmd = (textOverride ?? transcript).trim();
      if (!cmd) return;
      const previousName = interpretedBuyer.current;
      setError(null);
      setInfoMsg(null);
      setSuccessMsg(null);
      setInterpretation(null);
      setReviewTranscript(false);
      setInterpreting(true);
      interpretationRequest.current?.abort();
      const controller = new AbortController();
      interpretationRequest.current = controller;
      try {
        const res = await apiRequest<InterpretationResponse>('/api/v1/voice/interpret', {
          method: 'POST',
          body: JSON.stringify({ transcript: cmd, ...(spokenInvoice ? { format: 'spoken-invoice' } : {}), ...(mobileBuyer ? { customerId: mobileBuyer.id } : {}) }),
          headers: cloudNoticeVersion ? { 'X-Cloud-Notice': cloudNoticeVersion } : undefined,
          signal: controller.signal,
        });
        if (controller.signal.aborted) return false;
        setInterpretation(res);
        setReviewTranscript(needsReview);
        setUseNewBuyerName(false);
        const sameBuyer = !textOverride && previousName && previousName === res.extracted.customer_name &&
          selectedCustomerId === (res.customerResolution.selected?.id ?? null);
        interpretedBuyer.current = res.extracted.customer_name;
        setBuyerDetails(previous => sameBuyer ? { ...previous, ...res.extracted.buyer_details }
          : buyerFormDetails(res.extracted.buyer_details, res.customerResolution.selected));
        setSelectedCustomerId(res.customerResolution.selected?.id ?? null);
        setDraftBuyerName(res.extracted.customer_name ?? '');
        const resolvedItems = res.itemResolutions
          .flatMap((r, sourceIndex) => r.selected ? [{
            sourceIndex,
            productId: r.selected!.id,
            sku: r.selected!.sku,
            productName: r.selected!.name,
            hsnCode: r.selected!.hsnCode,
            unit: r.unit ?? r.selected!.unit,
            quantity: r.quantity ?? '',
            unitPrice: res.pricing === 'catalog' ? r.selected!.sellingPrice : canSetPrices && !res.extracted.items[sourceIndex]?.price_needs_review ? (res.extracted.items[sourceIndex]?.unit_price ?? '') : '',
            catalogUnitPrice: r.selected!.sellingPrice,
            stockOnHand: r.selected!.stockOnHand,
            gstRatePercent: r.selected!.gstRatePercent,
          }] : []);
        setSelectedItems(resolvedItems);
        return true;
      } catch (err) {
        if (!controller.signal.aborted) setError(err instanceof ApiClientError
          ? [err.payload.userMessage, err.payload.recommendedAction].filter(Boolean).join(' ')
          : 'Could not interpret the command. Your transcript is still available. Try Interpret again.');
        return false;
      } finally {
        if (!controller.signal.aborted) setInterpreting(false);
      }
    },
    [canSetPrices, cloudNoticeVersion, mobileBuyer, recordedInvoice, selectedCustomerId, sttMode, transcript],
  );

  async function startBackendStt(purpose: RecordingPurpose = 'invoice') {
    if (startingMicRef.current || mediaRecorderRef.current || isFinalizingVoice) return;
    if (cloud.isBlocked('transcription')) {
      setInfoMsg('Set up local speech recognition on the VoxInvoice server to use the microphone. You can type or paste your command below.');
      return;
    }
    if (!cloud.notice || (cloud.notice.providers.transcription && !cloudNoticeVersion)) {
      setInfoMsg(cloud.notice?.cloudEnabled === false
        ? 'Ask the owner to enable cloud processing in Security & Privacy. You can type or paste the command below.'
        : 'Confirm the cloud processing notice to record, or type the command below.');
      return;
    }
    startingMicRef.current = true;
    setIsStartingMic(true);
    transcriptionRequest.current?.abort();
    const controller = new AbortController();
    transcriptionRequest.current = controller;
    interpretationRequest.current?.abort();
    setInterpreting(false);
    setError(null);
    setInfoMsg(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          ...(microphoneId ? { deviceId: { exact: microphoneId } } : {}),
          channelCount: { ideal: 1 },
          echoCancellation: { ideal: true },
          noiseSuppression: { ideal: true },
          autoGainControl: { ideal: true },
        },
      });
      if (!mountedRef.current) { stream.getTracks().forEach(track => track.stop()); return; }
      streamRef.current = stream;
      void updateMicrophones();
      const audioCtx = new AudioContext();
      audioCtxRef.current = audioCtx;
      void audioCtx.resume().catch(() => undefined);
      const source = audioCtx.createMediaStreamSource(stream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 64;
      source.connect(analyser);
      const dataArray = new Uint8Array(analyser.frequencyBinCount);
      let lastWaveUpdate = 0;
      const updateWave = (now: number) => {
        if (now - lastWaveUpdate >= 50) {
          lastWaveUpdate = now;
          analyser.getByteFrequencyData(dataArray);
          setWaveform(Array.from(dataArray, value => Math.max(6, Math.round((value / 255) * 90))));
        }
        animFrameRef.current = requestAnimationFrame(updateWave);
      };
      animFrameRef.current = requestAnimationFrame(updateWave);

      const preferredMimeType = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find(
        (mimeType) => typeof MediaRecorder.isTypeSupported !== 'function' || MediaRecorder.isTypeSupported(mimeType),
      );
      const recorder = preferredMimeType ? new MediaRecorder(stream, { mimeType: preferredMimeType }) : new MediaRecorder(stream);
      const chunks: Blob[] = [];
      const consent = cloudNoticeVersion;
      const stopAtLimit = window.setTimeout(() => {
        if (recorder.state === 'recording') recorder.stop();
      }, 44_000);
      controller.signal.addEventListener('abort', () => window.clearTimeout(stopAtLimit), { once: true });
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunks.push(e.data);
      };
      recorder.onstop = async () => {
        if (purpose === 'invoice') stoppedVoiceAt.current = performance.now();
        window.clearTimeout(stopAtLimit);
        mediaRecorderRef.current = null;
        setIsRecording(false);
        setIsFinalizingVoice(true);
        setWaveform(Array(32).fill(8));

        try {
          setInfoMsg('Finishing transcription…');
          let stt: { transcript: string; issue?: 'no-speech' | 'overlapping-voices' | 'review-transcript' };
          const current = () => mountedRef.current && !controller.signal.aborted;
          releaseAudio();
          const mimeType = recorder.mimeType || chunks[0]?.type || 'audio/webm';
          const rawBlob = new Blob(chunks, { type: mimeType });
          if (rawBlob.size === 0) {
            setInfoMsg(null);
            setError('No audio was captured. Check that your microphone is connected, then try again.');
            return;
          }
          let uploadBlob = rawBlob;
          let fileName = mimeType.includes('mp4') ? 'command.m4a' : 'command.webm';
          try {
            const prepared = await encodeBlobToWav16kMono(rawBlob);
            if (!current()) return;
            if (!prepared) {
              setInfoMsg('The microphone captured silence. Check your input device and try again close to the microphone.');
              return;
            }
            uploadBlob = prepared;
            fileName = 'command.wav';
          } catch {
            // Keep the original file when the browser cannot decode it.
          }
          if (!current()) return;
          const form = new FormData();
          form.append('audio', uploadBlob, fileName);
          form.append('language', language);
          stt = await apiRequest('/api/v1/voice/transcribe', { method: 'POST', body: form, signal: controller.signal,
            headers: consent ? { 'X-Cloud-Notice': consent } : {} });
          if (!current()) return;
          setInfoMsg(null);
          if (purpose === 'invoice') setIsFinalizingVoice(false);
          if (stt.transcript) {
            if (purpose === 'mobile') {
              const number = spokenMobileNumber(stt.transcript);
              setMobileNumber(number);
              if (!/^[6-9][0-9]{9}$/u.test(number) || stt.issue === 'overlapping-voices') {
                setMobileMessage('Check the dictated digits and use Find customer, or say the ten digits again.');
                return;
              }
              await lookupMobile(number);
              return;
            }
            if (purpose === 'buyer') {
              const { details } = await apiRequest<{ details: Partial<BuyerBillingDetails> }>('/api/v1/voice/buyer-details', {
                method: 'POST', signal: controller.signal, body: JSON.stringify({ transcript: stt.transcript }),
              });
              if (!current()) return;
              if (Object.keys(details).length) {
                setBuyerDetails(previous => ({ ...previous, ...details }));
                setInfoMsg('Review the buyer details from your recording before issuing.');
              } else {
                setInfoMsg('Could not identify the billing details. Try “Market Road, Bagalkote, Karnataka” or say the GSTIN one character at a time.');
              }
              return;
            }
            if (purpose === 'prices') {
              const { prices, unresolved } = await apiRequest<{ prices: Array<{ index: number; unitPrice: string }>; unresolved: number }>('/api/v1/voice/prices', {
                method: 'POST', signal: controller.signal,
                body: JSON.stringify({ transcript: stt.transcript, lines: selectedItems.map(item => ({
                  index: item.sourceIndex, productName: item.productName, unit: item.unit,
                  spokenName: interpretation?.itemResolutions[item.sourceIndex]?.spokenName ?? item.productName,
                })) }),
              });
              if (!current()) return;
              setSelectedItems(items => items.map(item => {
                const price = prices.find(value => value.index === item.sourceIndex);
                return price ? { ...item, unitPrice: price.unitPrice } : item;
              }));
              setInfoMsg(!prices.length ? 'Could not match a spoken price. Say the product name followed by “ದರ” or “rate” and the amount.'
                : unresolved ? 'Review the matched prices and enter any missing prices.' : 'Review the selling prices from your recording.');
              return;
            }
            setTranscript(stt.transcript);
            setRecordedInvoice(true);
            const needsReview = stt.issue === 'review-transcript';
            const interpreted = await interpretCommand(stt.transcript, needsReview, true);
            if (needsReview && current()) {
              if (interpreted) {
                setInfoMsg('Review the transcript, quantities and stock matches before confirming.');
              }
              transcriptInputRef.current?.focus();
            }
          } else {
            setInfoMsg(stt.issue === 'overlapping-voices'
              ? 'Other voices made the invoice hard to hear. Record again with the microphone closer to you.'
              : 'No clear speech was detected. Try speaking close to the microphone or type your command below.');
            transcriptInputRef.current?.focus();
          }
        } catch (err) {
          if (controller.signal.aborted || !mountedRef.current) return;
          setInfoMsg(null);
          if (err instanceof ApiClientError && err.payload.errorCode === 'STT_UNAVAILABLE') {
            setError(
              `${err.payload.userMessage} ${err.payload.recommendedAction ?? 'Type the command below to continue.'}`,
            );
          } else {
            setError(err instanceof ApiClientError ? err.payload.userMessage : 'Audio transcription failed. Try the microphone again or type the command.');
          }
        } finally {
          if (!controller.signal.aborted && mountedRef.current) {
            setIsFinalizingVoice(false);
          }
        }
      };

      recorder.onerror = () => {
        recorder.onstop = null;
        controller.abort();
        mediaRecorderRef.current = null;
        releaseAudio();
        setWaveform(Array(32).fill(8));
        setIsRecording(false);
        setError('Audio recording stopped unexpectedly. Check your microphone and try again.');
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      if (purpose === 'invoice') {
        stoppedVoiceAt.current = null;
        setVoicePreviewMs(null);
        interpretedBuyer.current = undefined;
        setInterpretation(null);
        setSelectedCustomerId(null);
        setSelectedItems([]);
        setReviewTranscript(false);
      }
      if (purpose === 'mobile') { clearMobileBuyer(); setMobileMatches([]); setMobileMessage(''); }
      setRecordingPurpose(purpose);
      setIsRecording(true);
    } catch (error) {
      controller.abort();
      mediaRecorderRef.current = null;
      releaseAudio();
      if (mountedRef.current) {
        setError(error instanceof DOMException && ['OverconstrainedError', 'NotFoundError'].includes(error.name)
          ? 'The selected microphone is unavailable. Reconnect it or choose another input.'
          : 'Unable to start recording. Check microphone permissions and your input device.');
      }
    } finally {
      startingMicRef.current = false;
      if (mountedRef.current) setIsStartingMic(false);
    }
  }

  function stopBackendStt() {
    const recorder = mediaRecorderRef.current;
    if (recorder?.state === 'recording') recorder.stop();
  }

  async function toggleRecording() {
    if (isRecording) {
      stopBackendStt();
      return;
    }
    if (sttMode === 'backend') {
      await startBackendStt();
    } else {
      transcriptInputRef.current?.focus();
    }
  }

  const resolvedBuyer = interpretation?.customerResolution.selected?.id === selectedCustomerId
    ? interpretation?.customerResolution.selected
    : interpretation?.customerResolution.candidates.find(candidate => candidate.id === selectedCustomerId);
  const editingBuyerName = interpretation?.customerResolution.status === 'NEW_BUYER' || useNewBuyerName ||
    (interpretation?.extracted.intent === 'create_invoice' && interpretation.customerResolution.status === 'NOT_FOUND');
  const namedBuyer = editingBuyerName
    ? draftBuyerName.trim()
    : resolvedBuyer?.status === 'UNVERIFIED' ? resolvedBuyer.name : '';
  const canEnterBuyerDetails = editingBuyerName || Boolean(resolvedBuyer?.canCompleteBuyer);
  const buyerStateName = buyerDetails.state || buyerBillingStates.find(state => state.code === actualBusinessState)?.name || '';
  const enteredBuyerState = canEnterBuyerDetails ? buyerBillingStates.find(state =>
    state.name.toLowerCase() === buyerStateName.toLowerCase() ||
    (buyerStateName === resolvedBuyer?.state && state.code === resolvedBuyer.stateCode)) : undefined;
  const buyerGstin = buyerDetails.gstin.trim();
  const invalidBuyerGstin = Boolean(buyerGstin && (!gstinPattern.test(buyerGstin) ||
    (enteredBuyerState && !buyerGstin.startsWith(enteredBuyerState.code))));
  const newBuyerDetails: BuyerBillingDetails | undefined = namedBuyer && enteredBuyerState && buyerDetails.billingAddress.trim() && !invalidBuyerGstin
    ? { billingAddress: buyerDetails.billingAddress.trim(), state: enteredBuyerState.name, ...(buyerGstin ? { gstin: buyerGstin } : {}) }
    : undefined;
  const unfinishedBuyerDetails = Boolean(canEnterBuyerDetails && !newBuyerDetails && (buyerDetails.billingAddress.trim() || buyerDetails.state || buyerGstin));
  const allItemsReady = selectedItems.length > 0 && selectedItems.length === interpretation?.itemResolutions.length && selectedItems.every(item => Number(item.quantity) > 0);
  const usesCatalogPricing = interpretation?.pricing === 'catalog';
  const canEditPrices = canSetPrices && !usesCatalogPricing;
  const pricesComplete = allItemsReady && selectedItems.every(item => OwnerUnitPriceSchema.safeParse(item.unitPrice).success);
  let previewCalc: InvoiceCalculationResult | null = null;
  if (actualBusinessState && (selectedCustomerId || namedBuyer) && allItemsReady) {
    try {
      const custStateCode = namedBuyer ? enteredBuyerState?.code : resolvedBuyer?.stateCode;
      if (!custStateCode && !namedBuyer) throw new Error('Select a customer with a valid state.');
      previewCalc = calculateInvoice({
        businessStateCode: actualBusinessState,
        customerStateCode: custStateCode ?? actualBusinessState,
        items: selectedItems.map(item => ({ ...item, unitPrice: item.unitPrice || '0' })),
        roundToNearestRupee: true,
      });
    } catch {
      previewCalc = null;
    }
  }
  const voicePreviewReady = Boolean(previewCalc && pricesComplete);
  useEffect(() => {
    if (!voicePreviewReady || stoppedVoiceAt.current === null) return;
    setVoicePreviewMs(Math.round(performance.now() - stoppedVoiceAt.current));
    stoppedVoiceAt.current = null;
  }, [voicePreviewReady]);

  async function handleCreateDraft() {
    if (reviewTranscript || (!selectedCustomerId && !namedBuyer) || !allItemsReady || unfinishedBuyerDetails) return;
    if (interpretation && selectedItems.length !== interpretation.itemResolutions.length) {
      setError('Resolve every requested product and quantity before creating the draft.');
      return;
    }
    if (!previewCalc) { setError('Review the invoice total and complete all required fields.'); return; }
    if (usesCatalogPricing && !pricesComplete) { setError('Configure a standard selling price in TallyPrime for every matched item, then interpret again.'); return; }
    if (selectedItems.some(item => item.unitPrice && !OwnerUnitPriceSchema.safeParse(item.unitPrice).success)) {
      setError('Enter a positive selling price with up to two decimal places, or leave it blank to save a draft.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const { draft } = await apiRequest<{ draft: { id: string; version: number; contentHash: string; status: string } }>('/api/v1/invoices/drafts', {
        method: 'POST',
        body: JSON.stringify({
          ...(namedBuyer ? { draftBuyerName: namedBuyer, newBuyerDetails } : { customerId: selectedCustomerId }),
          usesOwnerPricing: !usesCatalogPricing,
          items: selectedItems.map((i) => ({
            productId: i.productId,
            quantity: i.quantity,
            unit: i.unit,
            discountPercent: i.discountPercent ?? '0',
            expectedStock: { hsnCode: i.hsnCode, unitPrice: i.catalogUnitPrice, gstRatePercent: i.gstRatePercent },
            ...(canEditPrices && i.unitPrice ? { ownerUnitPrice: i.unitPrice } : {}),
          })),
        }),
      });
      const notice = draft.status === 'DRAFT' ? { message: 'Draft saved. Complete the buyer details in All Invoices.' }
        : previewMode || !pricesComplete ? { message: 'Invoice draft saved.' } : await issueReviewedInvoice(draft);
      setInterpretation(null);
      interpretedBuyer.current = undefined;
      setSelectedItems([]);
      setMobileBuyer(undefined);
      setSelectedCustomerId(null);
      setMobileNumber('');
      setMobileMatches([]);
      setMobileMessage('');
      setTranscript('');
      setRecordedInvoice(false);
      onDraftCreated(notice);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.payload.userMessage : 'Draft creation failed.');
    } finally {
      setSubmitting(false);
    }
  }

  function useChatBuyerName() {
    setMobileBuyer(undefined);
    setDraftBuyerName(interpretation?.extracted.customer_name ?? '');
    setBuyerDetails(buyerFormDetails(interpretation?.extracted.buyer_details));
    setUseNewBuyerName(true);
    setSelectedCustomerId(null);
  }

  function showCustomerMatches() {
    setBuyerDetails(buyerFormDetails(interpretation?.extracted.buyer_details, interpretation?.customerResolution.selected));
    setUseNewBuyerName(false);
    setSelectedCustomerId(interpretation?.customerResolution.selected?.id ?? null);
  }

  async function rememberVocabulary(kind: 'customer' | 'product', phrase: string, targetId: string) {
    setSavingVocabulary(true);
    setError(null);
    try {
      const { name } = await apiRequest<{ name: string }>('/api/v1/voice/vocabulary', {
        method: 'POST', body: JSON.stringify({ kind, phrase, targetId }),
      });
      setSuccessMsg(`Remembered “${phrase}” as ${name}.`);
    } catch (error) {
      setError(error instanceof ApiClientError ? error.payload.userMessage : 'Could not save this spoken wording.');
    } finally {
      setSavingVocabulary(false);
    }
  }

  function speakTotal() {
    if (!previewCalc || !('speechSynthesis' in window)) return;
    const message = new SpeechSynthesisUtterance(`Invoice total is ${previewCalc.grandTotal} Indian rupees.`);
    message.lang = 'en-IN';
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(message);
  }

  function interpretCurrentTranscript() {
    if (!voiceBusy && !interpreting) void interpretCommand();
  }

  const throttledCreateDraft = useThrottleCallback(() => {
    if (!submitting) void handleCreateDraft();
  }, 800);

  useKeyboardShortcuts([
    {
      key: 'm',
      ctrlOrMeta: true,
      allowInInput: true,
      handler: () => {
        if (sttMode !== 'manual') void toggleRecording();
      },
    },
    {
      key: 'Enter',
      ctrlOrMeta: true,
      allowInInput: true,
      handler: () => {
        if (voiceBusy || reviewTranscript) return;
        if (previewCalc && (selectedCustomerId || namedBuyer) && !submitting) {
          throttledCreateDraft();
        } else if (transcript.trim() && !interpreting) {
          interpretCurrentTranscript();
        }
      },
    },
  ]);


  const avgWaveEnergy = Math.min(
    1,
    waveform.reduce((sum, val) => sum + val, 0) / Math.max(1, waveform.length * 100),
  );

  return (
    <div className="space-y-6 max-w-5xl">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <KineticText
              text="Voice Workspace"
              as="h2"
              mode="words"
              className="vox-section-title text-foreground"
            />
          </div>
          <p className="text-sm text-muted-foreground mt-1 max-w-[65ch]">
            Describe the sale in your own words. Include the buyer or dealer and the items you sold. You can also mention the billing address, state and GSTIN.
          </p>
        </div>

        <div className="flex min-w-0 max-w-full items-center gap-3 flex-wrap">
          <span className="text-[13px] text-muted-foreground inline-flex items-center gap-1.5">
            <Shield className="w-3.5 h-3.5 text-primary" aria-hidden="true" />
            Audio processed in memory
          </span>
          <select
            value={language}
            onChange={(e) => {
              transcriptionRequest.current?.abort();
              setInfoMsg(null);
              setSelectedLanguage(e.target.value);
            }}
            aria-label="Speech language"
            disabled={voiceBusy}
            className="h-8 min-w-0 max-w-full rounded-md border border-border bg-secondary px-2.5 text-[13px] text-foreground focus-visible:outline-2 focus-visible:outline-black"
          >
            <option value="en-IN">English (India)</option>
            <option value="mr-IN">Marathi (मराठी)</option>
            <option value="kn-IN">Kannada (ಕನ್ನಡ)</option>
            <option value="auto">Auto-detect (Kannada, Hindi, English or mixed)</option>
            <option value="hi-IN">Hindi (हिन्दी)</option>
            <option value="ta-IN">Tamil (தமிழ்)</option>
            <option value="te-IN">Telugu (తెలుగు)</option>
          </select>
        </div>
      </div>

      {/* Mode Switcher */}
      <Tabs
        value={sttMode}
        onValueChange={(v) => {
          if (voiceBusy) return;
          setSttMode(v as SttMode);
          setError(null);
          setInfoMsg(null);
        }}
      >
        <TabsList className="grid w-full min-w-0 grid-cols-2 sm:inline-flex sm:w-auto">
          <TabsTrigger value="backend" className="min-h-11 min-w-0 whitespace-normal px-1.5 sm:px-3">
            <Mic className="w-3.5 h-3.5 shrink-0" />
            Voice to text
          </TabsTrigger>
          <TabsTrigger value="manual" className="min-h-11 min-w-0 whitespace-normal px-1.5 sm:px-3">
            <Keyboard className="w-3.5 h-3.5 shrink-0" />
            Text & dictation
          </TabsTrigger>
        </TabsList>
      </Tabs>
      {sttMode === 'backend' && (
        <div className="flex flex-wrap items-end gap-x-4 gap-y-2 text-xs text-muted-foreground">
          {microphones.length > 0 && (
            <label className="grid gap-1">
              Microphone
              <select value={microphoneId} onChange={event => setMicrophoneId(event.target.value)} disabled={voiceBusy}
                className="h-8 w-full min-w-0 max-w-64 rounded-md border border-border bg-secondary px-2 text-foreground">
                <option value="">System default</option>
                {microphones.map((device, index) => <option key={device.deviceId} value={device.deviceId}>{device.label || `Microphone ${index + 1}`}</option>)}
              </select>
            </label>
          )}
          <p>Sarvam transcribes your speech after you stop recording.</p>
        </div>
      )}

      {sttMode === 'manual' && <p className="text-xs text-muted-foreground">Type or paste the command, then select Interpret.</p>}
      <CloudProcessingNotice cloud={cloud} uses={['transcription', 'interpretation']} disabled={voiceBusy} />

      <Card>
        <CardContent className="space-y-3 p-4">
          <label htmlFor="invoice-customer-mobile" className="block text-sm font-semibold">Customer mobile number</label>
          <div className="flex flex-wrap items-center gap-2">
            <Input id="invoice-customer-mobile" type="tel" inputMode="tel" maxLength={30}
              className="min-w-0 sm:max-w-56" value={mobileNumber} placeholder="10-digit mobile number"
              disabled={voiceBusy || lookingUpMobile || interpreting || submitting}
              onChange={event => { clearMobileBuyer(); setMobileMatches([]); setMobileMessage(''); setMobileNumber(event.target.value); }}
              onKeyDown={event => { if (event.key === 'Enter' && mobileNumber.trim()) void lookupMobile(mobileNumber); }} />
            <Button type="button" variant="outline" disabled={!mobileNumber.trim() || voiceBusy || lookingUpMobile || interpreting || submitting}
              onClick={() => void lookupMobile(mobileNumber)}>{lookingUpMobile ? 'Finding customer…' : 'Find customer'}</Button>
            <Button type="button" variant="outline"
              disabled={lookingUpMobile || interpreting || submitting || (voiceBusy && !(isRecording && recordingPurpose === 'mobile'))}
              onClick={() => isRecording ? stopBackendStt() : void startBackendStt('mobile')}>
              {isRecording && recordingPurpose === 'mobile' ? <MicOff aria-hidden="true" /> : <Mic aria-hidden="true" />}
              {isRecording && recordingPurpose === 'mobile' ? 'Stop dictating mobile number' : 'Dictate mobile number'}
            </Button>
          </div>
          {mobileMessage && <p role="status" className="text-sm text-muted-foreground">{mobileMessage}</p>}
          {mobileMatches.length > 0 && <ul className="flex flex-wrap gap-2">
            {mobileMatches.map(buyer => <li key={buyer.id}>
              <Button type="button" variant="outline" disabled={voiceBusy || interpreting || submitting}
                onClick={() => chooseMobileBuyer(buyer)}>Use {buyer.name}{buyer.state ? ` · ${buyer.state}` : ''}</Button>
              {mobileMatches.length > 1 && buyer.billingAddress && <p className="mt-1 text-xs text-muted-foreground">{buyer.billingAddress}</p>}
            </li>)}
          </ul>}
          {mobileBuyer && <div className="flex flex-wrap items-center gap-2 text-sm">
            <span>Invoicing <strong>{mobileBuyer.name}</strong>. Say or type the products, quantities, and prices.</span>
            <Button type="button" variant="ghost" size="sm" disabled={voiceBusy || interpreting || submitting}
              onClick={clearMobileBuyer}>Clear selected customer</Button>
          </div>}
        </CardContent>
      </Card>

      {/* Capture & Command Console */}
      <Card>
        <CardContent className="p-4 sm:p-6 space-y-5">
          <div className="flex flex-col md:flex-row items-center gap-6">
            <div className="relative shrink-0">
              <AcousticPulse active={isRecording} />
              <motion.button
                type="button"
                whileTap={{ scale: 0.94 }}
                onClick={() => void toggleRecording()}
                disabled={sttMode === 'manual' || isStartingMic || isFinalizingVoice}
                title={
                  sttMode === 'manual'
                    ? 'Text-only mode — type below'
                    : isRecording
                      ? 'Stop recording'
                      : 'Start voice recording'
                }
                className={`relative h-20 w-20 rounded-full flex items-center justify-center transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${isRecording
                  ? 'bg-red-50 border-2 border-red-400 text-red-700'
                  : 'bg-primary hover:bg-primary/90 text-primary-foreground'
                  }`}
                aria-label={isRecording ? 'Stop recording' : 'Start voice recording'}
              >
                {isRecording ? <MicOff className="w-7 h-7" /> : <Mic className="w-7 h-7" />}
              </motion.button>
            </div>

            <div className="flex-1 w-full space-y-2.5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span className="font-medium flex items-center gap-2">
                  {isRecording && <VoicePulseLottie active className="size-5 shrink-0" />}
                  {isStartingMic
                    ? 'Opening microphone…'
                    : isRecording
                    ? 'Listening: click microphone to stop'
                    : sttMode === 'manual'
                      ? 'Type your command below'
                      : 'Press the microphone to record a voice command'}
                </span>
              </div>

              <div className="vox-voice-signal h-12 flex min-w-0 items-center gap-1 rounded-lg px-3 py-2 border border-border overflow-hidden" aria-hidden="true">
                {waveform.map((height, i) => (
                  <motion.div
                    key={i}
                    animate={{ height: `${Math.max(8, height * 0.9)}%` }}
                    transition={{ duration: 0.07, ease: 'linear' }}
                    className={`flex-1 rounded-full ${isRecording ? 'bg-primary' : 'bg-primary/30'
                      }`}
                  />
                ))}
              </div>
            </div>
            <VoiceVisual energy={avgWaveEnergy} active={isRecording} processing={interpreting} />
          </div>

          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="voice-transcript" className="block text-xs font-medium text-muted-foreground">
                Command transcript <span className="hidden text-[10px] opacity-60 sm:inline">(Ctrl+M mic · Ctrl+Enter run)</span>
              </label>
              <div className="flex items-center gap-2 text-[11px]">
                {transcript && !voiceBusy && (
                  <button
                    type="button"
                    onClick={() => {
                      setTranscript('');
                      interpretedBuyer.current = undefined;
                      setRecordedInvoice(false);
                      setInterpretation(null);
                      setSelectedItems([]);
                      setReviewTranscript(false);
                    }}
                    className="text-[#555555] hover:text-black underline cursor-pointer"
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>
            <div className="flex flex-wrap gap-2.5">
              <textarea
                id="voice-transcript"
                ref={transcriptInputRef}
                lang={language === 'auto' ? undefined : language}
                rows={3}
                className="w-full min-w-0 resize-y rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground"
                value={transcript}
                readOnly={voiceBusy}
                onChange={(e) => {
                  setTranscript(e.target.value);
                  setInfoMsg(null);
                  setError(null);
                  interpretationRequest.current?.abort();
                  setInterpreting(false);
                  setInterpretation(null);
                  setReviewTranscript(false);
                }}
                onKeyDown={event => {
                  if (event.key === 'Enter' && !event.shiftKey && !event.ctrlKey && !event.metaKey &&
                      !voiceBusy && !event.nativeEvent.isComposing && window.matchMedia('(pointer: fine)').matches) {
                    event.preventDefault();
                    interpretCurrentTranscript();
                  }
                }}
                placeholder="Describe the sale in your own words"
              />
              <Button
                type="button"
                disabled={voiceBusy || interpreting || transcript.trim().length < 4}
                onClick={interpretCurrentTranscript}
                size="default"
                className="min-h-11 px-5"
              >
                {interpreting ? (
                  <RefreshCw className="w-4 h-4 animate-spin" />
                ) : (
                  <Calculator className="w-4 h-4" />
                )}
                {interpreting ? 'Resolving…' : 'Interpret'}
              </Button>
              {reviewTranscript && (
                <Button type="button" variant="outline" onClick={() => { setReviewTranscript(false); setInfoMsg(null); }}>
                  Confirm transcript
                </Button>
              )}
            </div>
            {!voiceBusy && transcriptValidationHint && (
              <p className="text-xs text-amber-700">{transcriptValidationHint}</p>
            )}

          </div>
        </CardContent>
      </Card>

      {/* Feedback Banners */}
      <AnimatePresence>
        {error && (
          <motion.div
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            className="rounded-lg bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-800 flex items-start gap-2.5"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
            <span>{error}</span>
          </motion.div>
        )}
        {infoMsg && !error && (
          <motion.div
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            className="rounded-lg bg-[#F9F9F9] border border-[#eeeeee] px-4 py-3 text-sm text-black flex items-start gap-2.5"
          >
            <Info className="w-4 h-4 shrink-0 mt-0.5 text-black" />
            <span>{infoMsg}</span>
          </motion.div>
        )}
        {successMsg && (
          <motion.div
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            className="rounded-lg bg-[#F9FFFB] border border-[#01FF66]/40 px-4 py-3 text-sm text-black flex items-start gap-2.5"
          >
            <CheckCircle2 className="w-4 h-4 text-primary shrink-0 mt-0.5" />
            <span>{successMsg}</span>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Resolution Skeleton while interpreting */}
      {interpreting && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="bg-white border border-[#eeeeee] rounded-2xl p-6 space-y-4">
            <Skeleton className="h-4 w-44" />
            <Skeleton className="h-16 w-full rounded-xl" />
            <Skeleton className="h-16 w-full rounded-xl" />
          </div>
          <div className="bg-white border border-[#eeeeee] rounded-2xl p-6 space-y-4">
            <Skeleton className="h-4 w-48" />
            <Skeleton className="h-6 w-full" />
            <Skeleton className="h-6 w-full" />
            <Skeleton className="h-10 w-full rounded-xl" />
          </div>
        </div>
      )}

      {/* Resolution & Deterministic Preview */}
      <AnimatePresence>
        {!interpreting && interpretation && (
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            transition={{ type: 'spring', stiffness: 260, damping: 24 }}
            className="grid grid-cols-1 lg:grid-cols-2 gap-5"
          >
            {/* Master Data Resolution */}
            <Card className="vox-scroll-reveal">
              <CardHeader className="flex-row items-center justify-between space-y-0 pb-4">
                <CardTitle>Master data resolution</CardTitle>
                <Badge variant="secondary" className="capitalize">
                  {interpretation.extracted.intent.replace('_', ' ')}
                </Badge>
              </CardHeader>

              <CardContent className="space-y-4">
                {interpretation.stockSource && <p className="text-xs text-muted-foreground">Stock refreshed from {interpretation.stockSource} in TallyPrime.</p>}
                {interpretation.clarificationsNeeded.length > 0 && (
                  <div className="rounded-lg bg-accent/10 border border-accent/30 p-3 space-y-1">
                    {interpretation.clarificationsNeeded.map((c, idx) => (
                      <p key={idx} className="text-xs text-foreground flex items-start gap-2">
                        <AlertCircle className="w-3.5 h-3.5 text-accent shrink-0 mt-0.5" />
                        {c}
                      </p>
                    ))}
                  </div>
                )}

                <div>
                  <div className="text-xs text-muted-foreground mb-1.5 font-medium">Customer</div>
                  {interpretation.customerResolution.selected && !editingBuyerName ? (
                    <div className="p-3.5 rounded-lg bg-secondary/70 border border-primary/30">
                      <div className="text-sm font-semibold text-foreground">
                        {interpretation.customerResolution.selected.name}
                      </div>
                      <div className="text-xs text-muted-foreground mt-0.5">
                        {interpretation.customerResolution.selected.status === 'UNVERIFIED'
                          ? 'Billing details need review before posting.'
                          : `${interpretation.customerResolution.selected.state} (${interpretation.customerResolution.selected.stateCode}) · GSTIN: ${interpretation.customerResolution.selected.gstin ?? 'Unregistered'}`}
                      </div>
                      {interpretation.extracted.intent === 'create_invoice' && (
                        <Button type="button" variant="ghost" size="sm" disabled={voiceBusy} onClick={useChatBuyerName}>Use a different buyer name</Button>
                      )}
                    </div>
                  ) : interpretation.customerResolution.candidates.length > 0 && !editingBuyerName ? (
                    <div className="space-y-2">
                    <select aria-label="Confirm customer match"
                      value={selectedCustomerId ?? ''}
                      disabled={voiceBusy}
                      onChange={(e) => {
                        const buyer = interpretation.customerResolution.candidates.find(candidate => candidate.id === e.target.value);
                        setBuyerDetails(buyerFormDetails(undefined, buyer));
                        setSelectedCustomerId(buyer?.id ?? null);
                      }}
                      className="w-full h-10 bg-secondary border border-accent/40 rounded-lg px-3 text-sm text-foreground focus:outline-none focus:border-primary"
                    >
                      <option value="">Select matching customer…</option>
                      {interpretation.customerResolution.candidates.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name} {c.status === 'UNVERIFIED' ? '(billing details needed)' : c.state ? `(${c.state})` : ''}
                        </option>
                      ))}
                    </select>
                    {canSaveVocabulary && selectedCustomerId && resolvedBuyer?.status === 'ACTIVE' && interpretation.extracted.customer_name && (
                      <Button type="button" variant="outline" size="sm" disabled={savingVocabulary || reviewTranscript}
                        onClick={() => void rememberVocabulary('customer', interpretation.extracted.customer_name!, selectedCustomerId)}>
                        Remember this customer wording
                      </Button>
                    )}
                    {interpretation.extracted.intent === 'create_invoice' && (
                        <Button type="button" variant="ghost" size="sm" disabled={voiceBusy} onClick={useChatBuyerName}>
                        Use the spoken name for a new buyer
                      </Button>
                    )}
                    </div>
                  ) : editingBuyerName ? (
                    <div className="rounded-lg bg-secondary/50 border border-border p-3.5 space-y-2">
                      <label htmlFor="invoice-buyer-name" className="block text-xs font-medium">Buyer or dealer name</label>
                      <Input id="invoice-buyer-name" value={draftBuyerName} maxLength={200} disabled={voiceBusy} onChange={event => setDraftBuyerName(event.target.value)} />
                      <p className="text-xs text-muted-foreground">VoxInvoice will create the buyer’s TallyPrime ledger when the invoice is issued.</p>
                      {useNewBuyerName && <Button type="button" variant="ghost" size="sm" disabled={voiceBusy} onClick={showCustomerMatches}>Show customer matches</Button>}
                    </div>
                  ) : (
                    <div className="text-sm text-muted-foreground">{interpretation.extracted.intent === 'unknown'
                      ? 'Enter the buyer name followed by product quantities and units, then click Interpret.'
                      : 'Enter or confirm the buyer name in the transcript.'}</div>
                  )}
                  {canEnterBuyerDetails && (
                    <div className="mt-3 grid gap-3 rounded-lg border border-border p-3.5 sm:grid-cols-2">
                      {sttMode === 'backend' && <div className="sm:col-span-2">
                        <Button type="button" size="sm" variant="outline"
                          disabled={interpreting || submitting || (voiceBusy && !(isRecording && recordingPurpose === 'buyer'))}
                          onClick={() => isRecording ? stopBackendStt() : void startBackendStt('buyer')}>
                          {isRecording && recordingPurpose === 'buyer' ? <MicOff aria-hidden="true" /> : <Mic aria-hidden="true" />}
                          {isRecording && recordingPurpose === 'buyer' ? 'Stop dictating' : 'Dictate buyer details'}
                        </Button>
                      </div>}
                      <label className="grid gap-1.5 text-xs font-medium sm:col-span-2">
                        Billing address
                        <textarea value={buyerDetails.billingAddress} maxLength={500} rows={2} disabled={voiceBusy}
                          onChange={event => setBuyerDetails(previous => ({ ...previous, billingAddress: event.target.value }))}
                          className="rounded-lg border border-input bg-background px-3 py-2 text-sm text-foreground" />
                      </label>
                      <label className="grid gap-1.5 text-xs font-medium">
                        Billing state
                        <select value={enteredBuyerState?.name ?? ''} disabled={voiceBusy}
                          onChange={event => setBuyerDetails(previous => ({ ...previous, state: event.target.value }))}
                          className="min-w-0 rounded-lg border border-input bg-background px-3 py-2 text-sm text-foreground">
                          {!enteredBuyerState && <option value="">Select billing state</option>}
                          {buyerBillingStates.map(state => <option key={state.code} value={state.name}>{state.name}</option>)}
                        </select>
                      </label>
                      <label className="grid gap-1.5 text-xs font-medium">
                        GSTIN if registered
                        <Input value={buyerDetails.gstin} placeholder={demoBuyerGstin} maxLength={15} aria-invalid={invalidBuyerGstin} disabled={voiceBusy}
                          onChange={event => setBuyerDetails(previous => ({ ...previous, gstin: event.target.value.toUpperCase() }))} />
                        {!buyerDetails.gstin && <span className="font-normal text-muted-foreground">Demo GSTIN shown for preview. Enter the actual GSTIN for a registered buyer.</span>}
                      </label>
                      <p className="text-xs text-muted-foreground sm:col-span-2">
                        {invalidBuyerGstin ? 'Check the GSTIN format and billing state.' : newBuyerDetails ? 'Review these billing details before issuing.' :
                          !buyerDetails.billingAddress.trim() && !enteredBuyerState ? 'Say or enter the billing address and state.' :
                          enteredBuyerState ? 'Say or enter the billing address.' : 'Say or select the billing state.'}
                      </p>
                    </div>
                  )}
                </div>

                {selectedItems.length > 0 && (
                  <div>
                    <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-xs font-medium text-muted-foreground">
                      Resolved line items
                      {canEditPrices && sttMode === 'backend' && <Button type="button" variant="outline" size="sm"
                        onClick={() => void startBackendStt('prices')} disabled={voiceBusy || interpreting || submitting}>
                        <Mic aria-hidden="true" /> Dictate selling prices
                      </Button>}
                    </div>
                    <div className="space-y-2">
                      {selectedItems.map((item, idx) => (
                        <div
                          key={item.sourceIndex}
                          className="p-3.5 rounded-lg bg-secondary/70 border border-border flex flex-wrap items-center justify-between gap-3"
                        >
                          <div>
                            <div className="text-sm font-medium text-foreground">{item.productName}</div>
                            <div className="text-xs text-muted-foreground mt-0.5">
                              SKU {item.sku} · HSN {item.hsnCode} · GST {item.gstRatePercent}%
                            </div>
                            {item.stockOnHand !== undefined && <div className="text-xs text-muted-foreground">Stock on hand {item.stockOnHand} {item.unit}</div>}
                          </div>
                          <div className="text-right tabular-nums">
                            <label className="flex items-center gap-2 text-xs">
                              Quantity ({item.unit})
                              <Input className="w-24" type="number" min="0.001" step="any" value={item.quantity}
                                onChange={event => { const quantity = event.target.value; setSelectedItems(rows => rows.map((row, index) => index === idx ? { ...row, quantity } : row)); }} />
                            </label>
                            <label className="mt-2 flex items-center gap-2 text-xs">
                              Discount %
                              <Input className="w-24" type="number" min="0" max="100" step="0.01" value={item.discountPercent ?? '0'}
                                onChange={event => { const discountPercent = event.target.value; setSelectedItems(rows => rows.map((row, index) => index === idx ? { ...row, discountPercent } : row)); }} />
                            </label>
                            {canEditPrices ? <label className="mt-2 flex items-center gap-2 text-xs">
                              Selling price (₹/{item.unit})
                              <Input className="w-24" inputMode="decimal" aria-label={`${item.productName} selling price`}
                                placeholder="Enter price" value={item.unitPrice}
                                onChange={event => { const unitPrice = event.target.value; setSelectedItems(rows => rows.map((row, index) => index === idx ? { ...row, unitPrice } : row)); }} />
                            </label> : <p className="mt-2 text-xs text-muted-foreground">
                              {usesCatalogPricing && Number(item.catalogUnitPrice) > 0
                                ? `Selling price ₹${item.catalogUnitPrice}/${item.unit}`
                                : usesCatalogPricing ? 'Standard selling price missing' : 'Selling price needs review'}
                            </p>}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {interpretation.itemResolutions.map((row, sourceIndex) => {
                  if (row.selected) return null;
                  const selectedLine = selectedItems.find(item => item.sourceIndex === sourceIndex);
                  return (
                    <div key={`${sourceIndex}:${row.spokenName}`} className="space-y-1.5">
                      <VoiceStockPicker id={`voice-stock-${sourceIndex}`} row={row} selected={selectedLine?.productId} onChoose={choice => {
                        setSelectedItems(items => {
                          const other = items.filter(item => item.sourceIndex !== sourceIndex);
                          if (!choice) return other;
                          const unitChanged = Boolean(row.unit && row.unit.toLowerCase() !== choice.unit.toLowerCase() &&
                            (row.status === 'UNIT_MISMATCH' || !row.candidates.some(candidate => candidate.id === choice.id)));
                          return [...other, {
                            sourceIndex, productId: choice.id, sku: choice.sku, productName: choice.name,
                            unit: choice.unit, quantity: unitChanged ? '' : row.quantity ?? '', hsnCode: choice.hsnCode,
                            gstRatePercent: choice.gstRatePercent, catalogUnitPrice: choice.sellingPrice,
                            stockOnHand: choice.stockOnHand,
                            unitPrice: usesCatalogPricing ? choice.sellingPrice : canEditPrices && !unitChanged && !interpretation.extracted.items[sourceIndex]?.price_needs_review ? (interpretation.extracted.items[sourceIndex]?.unit_price ?? '') : '',
                          }].sort((a, b) => a.sourceIndex - b.sourceIndex);
                        });
                      }} />
                      {canSaveVocabulary && row.canRemember && selectedLine && (
                        <Button type="button" variant="outline" size="sm" disabled={savingVocabulary || reviewTranscript}
                          onClick={() => void rememberVocabulary('product', row.spokenName, selectedLine.productId)}>
                          Remember this product wording
                        </Button>
                      )}
                    </div>
                  );
                })}
              </CardContent>
            </Card>

            {/* Deterministic GST Preview */}
            <Card className="vox-scroll-reveal">
              <CardHeader className="pb-4">
                <CardTitle>Invoice preview</CardTitle>
                {canEnterBuyerDetails && !buyerGstin && <p className="text-xs text-muted-foreground">Demo buyer GSTIN {demoBuyerGstin} · preview only</p>}
                {voicePreviewMs !== null && <p className="text-xs text-muted-foreground">
                  Preview ready {(voicePreviewMs / 1000).toFixed(2)} s after recording stopped
                </p>}
              </CardHeader>

              <CardContent>
                {previewCalc ? (
                  <div className="space-y-5">
                    {pricesComplete ? <>
                    <div className="space-y-1.5">
                      {previewCalc.items.map((line, i) => (
                        <div key={line.productId || i} className="flex justify-between text-xs text-muted-foreground">
                          <span>
                            {line.productName} × {line.quantity}
                          </span>
                          <span className="tabular-nums">₹{line.lineTotal}</span>
                        </div>
                      ))}
                    </div>

                    <div className="space-y-2 text-sm border-t border-border pt-3">
                      {[
                        { label: 'Supply type', value: previewCalc.supplyType, mono: false },
                        { label: 'Taxable subtotal', value: `₹${previewCalc.taxableSubtotal}`, mono: true },
                        ...(previewCalc.supplyType === 'INTRA_STATE'
                          ? [
                            { label: 'CGST', value: `₹${previewCalc.cgstTotal}`, mono: true },
                            { label: 'SGST', value: `₹${previewCalc.sgstTotal}`, mono: true },
                          ]
                          : [{ label: 'IGST', value: `₹${previewCalc.igstTotal}`, mono: true }]),
                        { label: 'Rounding adjustment', value: `₹${previewCalc.roundingAdjustment}`, mono: true },
                      ].map(({ label, value, mono }) => (
                        <div key={label} className="flex justify-between text-muted-foreground">
                          <span>{label}</span>
                          <span className={mono ? 'tabular-nums' : ''}>{value}</span>
                        </div>
                      ))}

                      <div className="border-t border-border pt-3 flex justify-between items-baseline">
                        <span className="text-sm font-semibold text-foreground">Payable total</span>
                        <KineticCurrency
                          value={previewCalc.grandTotal}
                          className="font-display text-xl font-bold text-primary"
                        />
                      </div>
                      {'speechSynthesis' in window && <Button type="button" variant="secondary" size="sm" onClick={speakTotal}><Volume2 className="w-4 h-4" /> Read total aloud</Button>}
                    </div>
                    </> : <p className="text-sm text-muted-foreground">{usesCatalogPricing
                      ? 'Set the missing standard selling prices in TallyPrime, then interpret again.'
                      : 'Enter every selling price to calculate the payable total.'}</p>}

                    <div className="border-t border-border pt-3 text-[13px] text-muted-foreground">
                      Check the buyer, stock items, quantities and prices before issuing to TallyPrime.
                    </div>

                    {namedBuyer && !enteredBuyerState && <p className="text-xs text-muted-foreground">GST is estimated using the seller’s state until the buyer’s billing state is provided.</p>}
                    <div>
                      <Button
                        type="button"
                        size="lg"
                        disabled={reviewTranscript || voiceBusy || submitting || unfinishedBuyerDetails || (!selectedCustomerId && !namedBuyer) || (usesCatalogPricing && !pricesComplete)}
                        onClick={throttledCreateDraft}
                        className="w-full sm:w-auto"
                      >
                        {submitting ? (
                          <RefreshCw className="w-4 h-4 animate-spin" />
                        ) : (
                          <Send className="w-4 h-4" />
                        )}
                        {submitting ? 'Saving…' : namedBuyer && !newBuyerDetails ? 'Save buyer invoice draft' : previewMode || !pricesComplete ? 'Save invoice draft' : usesCatalogPricing ? 'Issue invoice and generate PDF' : 'Issue invoice'}
                      </Button>

                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col items-center justify-center h-40 text-center space-y-2 text-muted-foreground">
                    <Calculator className="w-7 h-7 opacity-30" aria-hidden="true" />
                    <p className="text-sm">
                      {selectedCustomerId || namedBuyer
                        ? 'Confirm each stock item and quantity to see the invoice total.'
                        : 'Resolve a customer and at least one product to compute the GST preview.'}
                    </p>
                  </div>
                )}
              </CardContent>
            </Card>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
