import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { OwnerUnitPriceSchema } from '@voxinvoice/shared';
import {
  Activity,
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  CheckSquare,
  FileText,
  IndianRupee,
  Keyboard,
  LayoutDashboard,
  Link2,
  Lock,
  LogOut,
  Mic,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  RefreshCw,
  ScanLine,
  Settings,
  Shield,
  TrendingUp,
  Users,
  UserCheck,
  Wifi,
  Zap,
} from 'lucide-react';
import { apiRequest, ApiClientError, getAccessToken, getBackendBaseUrl, setAccessToken, setBackendBaseUrl } from '../api/client';
import type { AuthUser } from './LoginScreen';
import { ThemeToggle, type ThemeMode } from './ThemeToggle';
import { VoiceWorkspace } from './VoiceWorkspace';
import { SalesOverview } from './SalesOverview';
import { issueReviewedInvoice, type IssuanceResponse } from '../utils/issue-invoice';
import { BillScannerWorkspace } from './BillScannerWorkspace';
import { MobileNavigation } from './MobileNavigation';
import { SarvamSettings } from './SarvamSettings';
import { ComplianceSettings } from './ComplianceSettings';
import { PrivacyRequests } from './PrivacyRequests';
import { CommandPalette, ShortcutsModal, type CommandItem } from './CommandPalette';
import { DataTable, type DataTableColumn } from './ui/data-table';
import { ListCardSkeleton, MetricCardSkeleton, TableSkeleton } from './ui/skeleton';
import { MasterEditor } from './MasterEditor';
import { StockItemsEditor } from './StockItemsEditor';
import { BrandWordmark } from './BrandWordmark';
import { SuccessToasts, ScrollFeedback } from './ui/workflow-motion';
import { AnimeCounter, useLenisScroll } from './ui/motion-primitives';
import {
  useAutosave,
  useDebouncedValue,
  useKeyboardShortcuts,
  useLocalStorageState,
  useThrottleCallback,
} from '../hooks/useUxPatterns';

// ── Types ─────────────────────────────────────────────────────────────────────

export type NavSection =
  | 'dashboard'
  | 'voice'
  | 'bill-scanner'
  | 'invoices'
  | 'customers'
  | 'products'
  | 'tally'
  | 'users'
  | 'audit'
  | 'security'
  | 'settings';

const NAV_ITEMS: Array<{ id: NavSection; label: string; icon: typeof LayoutDashboard; shortcut?: string }> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, shortcut: 'Alt+1' },
  { id: 'voice', label: 'Voice Workspace', icon: Mic, shortcut: 'Alt+2' },
  { id: 'bill-scanner', label: 'Bill Scanner', icon: ScanLine, shortcut: 'Alt+5' },
  { id: 'invoices', label: 'All Invoices', icon: FileText, shortcut: 'Alt+4' },
  { id: 'customers', label: 'Customers', icon: Users },
  { id: 'products', label: 'Products & Inventory', icon: Package },
  { id: 'tally', label: 'TallyPrime Integration', icon: Link2 },
  { id: 'users', label: 'Users & Roles', icon: UserCheck },
  { id: 'audit', label: 'Audit Logs', icon: Activity },
  { id: 'security', label: 'Security & Privacy', icon: Shield },
  { id: 'settings', label: 'System Settings', icon: Settings },
];

const NAV_GROUPS: Partial<Record<NavSection, string>> = {
  dashboard: 'Workspace', customers: 'Business', users: 'Administration',
};

interface DraftRecord {
  id: string;
  version: number;
  status: string;
  supplyType: string;
  taxableSubtotal: string;
  cgstTotal: string;
  sgstTotal: string;
  igstTotal: string;
  grandTotal: string;
  contentHash: string;
  usesOwnerPricing?: boolean;
  hasPdf?: boolean;
  createdAt: string;
  customer: { id: string; name: string; state: string; status?: string; tallyLedgerId?: string | null; billingAddress?: string;
    email?: string | null; mobile?: string | null };
  items: Array<{
    id: string;
    productId: string;
    sku: string;
    productName: string;
    hsnCode: string;
    quantity: string;
    unit: string;
    unitPrice: string;
    discountPercent?: string;
    lineTotal: string;
  }>;
  tallyVoucher?: { voucherNumber?: string | null; verificationStatus: string } | null;
}

interface DashboardSummary {
  totalInvoicesToday: number;
  totalSalesToday: string;
  pendingApprovals: number;
  failedTransactions: number;
  connectorOnline: boolean;
  recentInvoices: Array<Pick<DraftRecord, 'id' | 'status' | 'createdAt' | 'grandTotal' | 'tallyVoucher'> & { customer: { name: string } }>;
}

const recentInvoiceAmount = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });


function awaitsOwnerPrices(draft: DraftRecord) {
  return draft.usesOwnerPricing && draft.items.some(item => Number(item.unitPrice) <= 0);
}

function DraftBuyerDetails({ draft, onSaved }: { draft: DraftRecord; onSaved: () => void }) {
  const [billingAddress, setBillingAddress] = useState('');
  const [state, setState] = useState('');
  const [gstin, setGstin] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function saveBuyer() {
    setSaving(true);
    setError(null);
    try {
      await apiRequest(`/api/v1/invoices/drafts/${draft.id}`, {
        method: 'PUT', body: JSON.stringify({ expectedVersion: draft.version, newBuyerDetails: {
          billingAddress, state, ...(gstin.trim() ? { gstin: gstin.trim() } : {}),
        } }),
      });
      onSaved();
    } catch (issue) {
      setError(issue instanceof ApiClientError ? issue.payload.userMessage : 'Could not save the buyer details.');
    } finally { setSaving(false); }
  }

  const inputClass = 'rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground';
  return <form className="mt-4 grid gap-3 border-t border-border pt-3" onSubmit={event => { event.preventDefault(); if (!saving) void saveBuyer(); }}>
    <p className="text-sm text-muted-foreground">TallyPrime will verify or create the buyer ledger when this invoice is issued.</p>
    <label className="grid gap-1 text-sm text-foreground">Billing address
      <textarea className={inputClass} value={billingAddress} required maxLength={500} disabled={saving} onChange={event => setBillingAddress(event.target.value)} />
    </label>
    <label className="grid gap-1 text-sm text-foreground">Billing state
      <input className={inputClass} value={state} required maxLength={100} disabled={saving} onChange={event => setState(event.target.value)} />
    </label>
    <label className="grid gap-1 text-sm text-foreground">GSTIN if registered
      <input className={inputClass} value={gstin} maxLength={15} disabled={saving} onChange={event => setGstin(event.target.value.toUpperCase())} />
    </label>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    <button className="justify-self-start rounded-lg border border-border px-3 py-1.5 text-sm disabled:opacity-50" disabled={saving || !billingAddress.trim() || !state.trim()}>
      {saving ? 'Saving buyer details…' : 'Save buyer details'}
    </button>
  </form>;
}

function OwnerInvoicePrices({ draft, onSaved }: { draft: DraftRecord; onSaved: (draft: DraftRecord) => void }) {
  const [values, setValues] = useState(() => draft.items.map(item => Number(item.unitPrice) > 0 ? item.unitPrice : ''));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function savePrices() {
    setSaving(true);
    setError(null);
    try {
      const { draft: updated } = await apiRequest<{ draft: DraftRecord }>(`/api/v1/invoices/drafts/${draft.id}`, {
        method: 'PUT', body: JSON.stringify({ expectedVersion: draft.version, items: draft.items.map((item, index) => ({
          productId: item.productId, quantity: item.quantity, unit: item.unit, discountPercent: item.discountPercent ?? '0',
          ownerUnitPrice: values[index],
        })) }),
      });
      onSaved(updated);
    } catch (issue) {
      setError(issue instanceof ApiClientError ? issue.payload.userMessage : 'Could not save invoice prices.');
    } finally { setSaving(false); }
  }

  const complete = values.length > 0 && values.every(value => OwnerUnitPriceSchema.safeParse(value).success);
  return <form className="mt-4 grid gap-2 border-t border-border pt-3" onSubmit={event => { event.preventDefault(); if (complete && !saving) void savePrices(); }}>
    {draft.items.map((item, index) => <label key={item.id} className="flex flex-wrap items-center justify-between gap-2 text-sm text-foreground">
      {item.productName} · ₹ per {item.unit}
      <input className="w-28 rounded-lg border border-border bg-background px-2 py-1 text-right" value={values[index]}
        inputMode="decimal" disabled={saving} onChange={event => setValues(values => values.map((value, i) => i === index ? event.target.value : value))} />
    </label>)}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    <button className="justify-self-start rounded-lg border border-border px-3 py-1.5 text-sm disabled:opacity-50" disabled={!complete || saving}>
      {saving ? 'Saving prices…' : 'Save prices & recalculate'}
    </button>
  </form>;
}

// ── Sub-components ────────────────────────────────────────────────────────────

function StatusBadge({ status }: { status: string }) {
  const map: Record<string, string> = {
    PENDING_APPROVAL: 'bg-secondary text-secondary-foreground border-border',
    APPROVED: 'bg-secondary text-secondary-foreground border-border',
    REJECTED: 'bg-red-500/10 text-red-300 border-red-400/30',
    VERIFIED: 'bg-accent text-accent-foreground border-border',
  };
  const cls = map[status] ?? 'bg-muted text-muted-foreground border-border';
  return (
    <span className={`inline-block text-xs font-medium border rounded-full px-2.5 py-0.5 ${cls}`}>
      {status === 'VERIFIED' && <CheckCircle2 className="size-3" aria-hidden="true" />}
      {status === 'VERIFIED' ? 'Verified in TallyPrime' : status === 'PENDING_APPROVAL' || status === 'APPROVED' ? 'Ready to issue' : status.replaceAll('_', ' ')}
    </span>
  );
}

function SectionHeader({ title, subtitle, action }: { title: string; subtitle?: string; action?: React.ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-start justify-between gap-4">
      <div>
        <h2 className="vox-section-title text-[#f4faf5]">{title}</h2>
        {subtitle && <p className="text-sm text-[#a7b5ab] mt-0.5">{subtitle}</p>}
      </div>
      {action}
    </div>
  );
}

function EmptyState({ message, action }: { message: string; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center py-16 text-center text-[#a7b5ab] space-y-3 bg-[#101612] border border-white/12 rounded-lg">
      <FileText className="w-9 h-9 text-[#607166]" />
      <p className="text-sm">{message}</p>
      {action}
    </div>
  );
}

function ActionBtn({
  onClick,
  variant = 'primary',
  disabled,
  children,
}: {
  onClick: () => void;
  variant?: 'primary' | 'secondary' | 'danger';
  disabled?: boolean;
  children: React.ReactNode;
}) {
  const cls = {
    primary: 'bg-primary hover:bg-primary/90 text-primary-foreground font-semibold',
    secondary: 'bg-card border border-border hover:bg-muted text-foreground',
    danger: 'bg-red-500/10 border border-red-400/30 hover:bg-red-500/20 text-red-300',
  }[variant];
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={`min-h-11 rounded-lg px-3.5 py-1.5 text-xs font-medium cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed transition-colors lg:min-h-0 ${cls}`}
    >
      {children}
    </button>
  );
}

function TallyConnectorRegistration({ companyName }: { companyName?: string }) {
  const [deviceName, setDeviceName] = useState('');
  const [registration, setRegistration] = useState<{ deviceId: string; deviceSecret: string }>();
  const [registering, setRegistering] = useState(false);
  const [error, setError] = useState<string>();
  const registrationRequest = useRef<AbortController | null>(null);

  useEffect(() => () => registrationRequest.current?.abort(), []);

  async function registerConnector() {
    if (registrationRequest.current) return;
    const controller = new AbortController();
    registrationRequest.current = controller;
    setError(undefined);
    setRegistering(true);
    try {
      const result = await apiRequest<{ deviceId: string; deviceSecret: string }>('/api/v1/tally/devices', {
        method: 'POST',
        body: JSON.stringify({ deviceName: deviceName.trim() || undefined }),
        signal: controller.signal,
      });
      if (!controller.signal.aborted) setRegistration(result);
    } catch (failure) {
      if (!controller.signal.aborted) {
        setError(failure instanceof ApiClientError ? failure.payload.userMessage : 'Connector registration could not be completed.');
      }
    } finally {
      registrationRequest.current = null;
      if (!controller.signal.aborted) setRegistering(false);
    }
  }

  return (
    <section className="mb-5 space-y-3 rounded-xl border border-border bg-card p-4" aria-labelledby="connector-registration-heading">
      <h3 id="connector-registration-heading" className="font-semibold">Connect a TallyPrime computer</h3>
      <p className="text-sm text-muted-foreground">Register the Windows computer where your TallyPrime company is open. The connector uses an outbound connection to VoxInvoice.</p>
      {registration ? (
        <div className="space-y-3">
          <p role="status" className="text-sm font-medium">Connector registered. Save these settings in the connector’s private .env file on the TallyPrime computer before leaving this page. The secret is shown only once.</p>
          <dl className="grid gap-3 text-xs">
            {[
              ['BACKEND_WS_URL', getBackendBaseUrl().replace(/^http/, 'ws') + '/ws/connector'],
              ['CONNECTOR_DEVICE_ID', registration.deviceId],
              ['CONNECTOR_DEVICE_SECRET', registration.deviceSecret],
              ['TALLY_HOST', '127.0.0.1'],
              ['TALLY_PORT', '9000'],
            ].map(([label, value]) => <div key={label}>
              <dt className="font-medium">{label}</dt>
              <dd><code className="select-all break-all text-foreground">{value}</code></dd>
            </div>)}
            <div>
              <dt className="font-medium">TALLY_COMPANY_NAME</dt>
              <dd>{companyName ? <code className="select-all break-all">{companyName}</code> : 'Enter the exact company name configured for this VoxInvoice business.'}</dd>
            </div>
          </dl>
          <p className="text-sm text-muted-foreground">On the TallyPrime computer, enable the local XML server on port 9000 and open the configured company. Start the connector, then return here to verify the connection and loaded company.</p>
          <ActionBtn variant="secondary" onClick={() => setRegistration(undefined)}>Hide setup credentials</ActionBtn>
        </div>
      ) : (
        <form className="space-y-3" onSubmit={event => { event.preventDefault(); void registerConnector(); }}>
          <label htmlFor="tally-connector-name" className="block text-sm font-medium">Computer name <span className="font-normal text-muted-foreground">(optional)</span></label>
          <input id="tally-connector-name" value={deviceName} maxLength={120} disabled={registering}
            onChange={event => setDeviceName(event.target.value)} placeholder="Billing office"
            className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm" />
          <button type="submit" disabled={registering} className="min-h-11 rounded-lg bg-primary px-3.5 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-40">
            {registering ? 'Registering…' : 'Register connector'}
          </button>
        </form>
      )}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </section>
  );
}

function validateUrl(url: string): string | null {
  const trimmed = url.trim();
  if (!trimmed) return 'Backend URL is required.';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return 'URL must start with http:// or https://';
    }
    return null;
  } catch {
    return 'Enter a valid URL (e.g. http://127.0.0.1:4000).';
  }
}

// ── Main AppShell ─────────────────────────────────────────────────────────────

export function AppShell({
  user,
  onLogout,
  theme,
  onThemeChange,
  previewMode = false,
  phonePreview = false,
}: {
  user: AuthUser;
  onLogout: () => void;
  theme: ThemeMode;
  onThemeChange: (theme: ThemeMode) => void;
  previewMode?: boolean;
  phonePreview?: boolean;
}) {
  // Persistent sidebar navigation & collapse state
  const [savedNav, setActiveNav] = useLocalStorageState<NavSection>(
    previewMode ? 'voxinvoice.preview.nav.active' : 'voxinvoice.nav.active',
    previewMode ? 'dashboard' : 'voice',
  );
  const visibleNav = useMemo(() => NAV_ITEMS.filter(({ id }) => {
    if (id === 'settings' || id === 'security' || id === 'users') return user.role === 'OWNER';
    if (id === 'audit') return user.role === 'OWNER' || user.role === 'ACCOUNTANT';
    return true;
  }), [user.role]);
  const activeNav = visibleNav.some(item => item.id === savedNav) ? savedNav : 'dashboard';
  const [sidebarCollapsed, setSidebarCollapsed] = useLocalStorageState<boolean>(
    previewMode ? 'voxinvoice.preview.nav.collapsed' : 'voxinvoice.nav.collapsed',
    false,
  );

  const mainScrollRef = useRef<HTMLElement>(null);
  const reduceMotion = useReducedMotion();
  useLenisScroll(mainScrollRef, activeNav);

  const [loading, setLoading] = useState(false);
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [drafts, setDrafts] = useState<DraftRecord[]>([]);
  const [nextInvoicePage, setNextInvoicePage] = useState<{ before: string; beforeId: string } | null>(null);
  const [customers, setCustomers] = useState<Array<Record<string, unknown>>>([]);
  const [stockAlerts, setStockAlerts] = useState<{ available: boolean; items: { id: string; name: string; unit: string; stockQuantity: string; reorderThreshold: string }[] }>();
  const [inventoryRevision, setInventoryRevision] = useState(0);
  const [products, setProducts] = useState<Array<Record<string, unknown>>>([]);
  const [tallyStatus, setTallyStatus] = useState<Record<string, unknown> | null>(null);
  const [auditLogs, setAuditLogs] = useState<Array<Record<string, unknown>>>([]);
  const [usersList, setUsersList] = useState<Array<Record<string, unknown>>>([]);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);

  // Command palette & shortcuts modal
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);

  const [editingPricesId, setEditingPricesId] = useState<string | null>(null);
  const [editingBuyerId, setEditingBuyerId] = useState<string | null>(null);

  // Advanced filter states
  const [invoiceSearch, setInvoiceSearch] = useState('');
  const debouncedInvoiceSearch = useDebouncedValue(invoiceSearch.trim().toLowerCase(), 200);
  const [invoiceStatusFilter, setInvoiceStatusFilter] = useState<string>('ALL');
  const [invoiceSupplyFilter, setInvoiceSupplyFilter] = useState<string>('ALL');
  const [customerStatusFilter, setCustomerStatusFilter] = useState<string>('ALL');
  const [productGstFilter, setProductGstFilter] = useState<string>('ALL');
  const [stockGroupFilter, setStockGroupFilter] = useState('');
  const [liveStock, setLiveStock] = useState<{
    companyName: string;
    syncedCount: number;
    skipped: string[];
    issues: Record<string, string[]>;
    groups: Array<{ group: string; items: string[] }>;
  } | null>(null);
  const [syncingTally, setSyncingTally] = useState(false);
  const [settingUpPosting, setSettingUpPosting] = useState(false);
  const localTallyPreview = previewMode && tallyStatus?.localReadOnly === true;
  const localLiveTally = tallyStatus?.localLive === true;
  const tallyConnection = tallyStatus?.connection as { isTallyAvailable?: boolean; expectedCompanyName?: string; loadedCompanyName?: string; companyCountry?: string; isEducationalMode?: boolean } | null;
  const localCompanyVerified = Boolean(tallyConnection?.isTallyAvailable && tallyConnection.expectedCompanyName &&
    tallyConnection.loadedCompanyName === tallyConnection.expectedCompanyName);
  const [auditActionFilter, setAuditActionFilter] = useState<string>('ALL');

  // Settings URL with smart validation + debounced autosave
  const [backendUrlInput, setBackendUrlInput] = useState(
    () => localStorage.getItem('voxinvoice.settings.urlDraft') || getBackendBaseUrl(),
  );
  const debouncedBackendUrl = useDebouncedValue(backendUrlInput, 200);
  const urlValidationError = validateUrl(debouncedBackendUrl);
  const { status: urlAutosaveStatus } = useAutosave('voxinvoice.settings.urlDraft', backendUrlInput, 500);

  const sectionRequest = useRef<AbortController | null>(null);
  const [systemStatus, setSystemStatus] = useState<Record<string, string | number | boolean> | null>(null);
  useEffect(() => () => sectionRequest.current?.abort(), []);
  const loadSectionData = useCallback(
    async (section: NavSection, page?: { before: string; beforeId: string }) => {
      sectionRequest.current?.abort();
      const controller = new AbortController();
      sectionRequest.current = controller;
      async function request<T>(path: string): Promise<T> {
        const result = await apiRequest<T>(path, { signal: controller.signal });
        if (controller.signal.aborted) throw new DOMException('Cancelled', 'AbortError');
        return result;
      }
      setLoading(true);
      try {
        if (section === 'dashboard') {
          setSummary(await request('/api/v1/dashboard/summary'));
        } else if (section === 'invoices') {
          const query = new URLSearchParams(page);
          const status = invoiceStatusFilter;
          if (status !== 'ALL') query.set('status', status);
          if (invoiceSupplyFilter !== 'ALL') query.set('supplyType', invoiceSupplyFilter);
          if (debouncedInvoiceSearch) query.set('search', debouncedInvoiceSearch);
          const res = await request<{ drafts: DraftRecord[]; nextPage: typeof nextInvoicePage }>(`/api/v1/invoices/drafts?${query}`);
          setDrafts(current => {
            if (!page) return res.drafts;
            const loaded = new Set(current.map(draft => draft.id));
            return [...current, ...res.drafts.filter(draft => !loaded.has(draft.id))];
          });
          setNextInvoicePage(res.nextPage ?? null);
        } else if (section === 'customers') {
          const res = await request<{ customers: Array<Record<string, unknown>> }>('/api/v1/customers');
          setCustomers(res.customers);
        } else if (section === 'products') {
          const res = await request<{ products: Array<Record<string, unknown>> }>('/api/v1/products?refreshStock=true');
          setProducts(res.products);
        } else if (section === 'tally') {
          setTallyStatus(await request('/api/v1/tally/status'));
        } else if (section === 'audit') {
          const res = await request<{ logs: Array<Record<string, unknown>> }>('/api/v1/audit-logs');
          setAuditLogs(res.logs);
        } else if (section === 'users' && user.role === 'OWNER') {
          const res = await request<{ users: Array<Record<string, unknown>> }>('/api/v1/users');
          setUsersList(res.users);
        } else if (['settings', 'security'].includes(section) && user.role === 'OWNER') {
          setSystemStatus(await request('/api/v1/system/status'));
        }
      } catch (err) {
        if (controller.signal.aborted) return;
        if (err instanceof ApiClientError && err.status === 401) {
          setAccessToken(null);
          onLogout();
          return;
        }
        setBannerError(err instanceof ApiClientError ? err.payload.userMessage : 'Failed to load data.');
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    },
    [onLogout, user.role, invoiceStatusFilter, invoiceSupplyFilter, debouncedInvoiceSearch],
  );

  const throttledRefresh = useThrottleCallback(() => {
    void loadSectionData(activeNav);
  }, 800);

  useEffect(() => {
    void loadSectionData(activeNav);
  }, [activeNav, loadSectionData]);

  useEffect(() => {
    if (previewMode || user.role !== 'OWNER' || !['dashboard', 'products'].includes(activeNav)) return;
    const controller = new AbortController();
    async function refreshAlerts() {
      try {
        const result = await apiRequest<NonNullable<typeof stockAlerts>>('/api/v1/products/stock-alerts', { signal: controller.signal });
        if (!controller.signal.aborted) setStockAlerts(result);
      } catch {
        if (!controller.signal.aborted) setStockAlerts({ available: false, items: [] });
      }
    }
    void refreshAlerts();
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      void refreshAlerts();
      if (activeNav === 'products') {
        void apiRequest<{ products: Array<Record<string, unknown>> }>('/api/v1/products?refreshStock=true', { signal: controller.signal })
          .then(result => { if (!controller.signal.aborted) setProducts(result.products); })
          .catch(() => { /* The alert panel reports the stock connection status. */ });
      }
    }, 30_000);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [activeNav, inventoryRevision, previewMode, user.role]);

  const inventoryAlertPanel = !previewMode && user.role === 'OWNER' && stockAlerts && (
    <section className="mb-5 rounded-xl border border-border bg-card p-4 vox-scroll-reveal" aria-label="Low stock alerts" aria-live="polite">
      <h2 className="text-sm font-semibold">Low stock alerts</h2>
      {!stockAlerts.available ? <p className="mt-1 text-sm text-muted-foreground">Live stock is unavailable. Check the TallyPrime connection.</p>
        : stockAlerts.items.length ? <ul className="mt-2 space-y-1 text-sm">{stockAlerts.items.map(item => (
          <li key={item.id}><strong>{item.name}</strong> · {item.stockQuantity} {item.unit} left · Reorder below {item.reorderThreshold} {item.unit}</li>
        ))}</ul> : <p className="mt-1 text-sm text-muted-foreground">No items below their configured thresholds.</p>}
    </section>
  );

  // Auto-dismiss success after 4 s
  useEffect(() => {
    if (!bannerSuccess) return;
    const t = setTimeout(() => setBannerSuccess(null), 4000);
    return () => clearTimeout(t);
  }, [bannerSuccess]);

  // Global keyboard shortcuts
  useKeyboardShortcuts([
    { key: 'k', ctrlOrMeta: true, allowInInput: true, handler: () => setPaletteOpen((o) => !o) },
    { key: '?', shift: true, handler: () => setShortcutsOpen((o) => !o) },
    { key: '1', alt: true, allowInInput: true, handler: () => setActiveNav('dashboard') },
    { key: '2', alt: true, allowInInput: true, handler: () => setActiveNav('voice') },
    { key: '4', alt: true, allowInInput: true, handler: () => setActiveNav('invoices') },
    { key: '5', alt: true, allowInInput: true, handler: () => setActiveNav('bill-scanner') },
    {
      key: 'Escape',
      allowInInput: true,
      handler: () => {
        if (paletteOpen) setPaletteOpen(false);
        else if (shortcutsOpen) setShortcutsOpen(false);
      },
    },
  ]);

  const signingOut = useRef(false);
  const signOut = useCallback(async () => {
    if (signingOut.current) return;
    signingOut.current = true;
    try {
      if (getAccessToken()) await apiRequest('/api/v1/auth/logout', { method: 'POST' });
    } catch (error) {
      if (!(error instanceof ApiClientError && error.status === 401)) {
        setBannerError('Could not confirm sign-out with the server. Check your connection and try again.');
        return;
      }
    } finally {
      signingOut.current = false;
    }
    setAccessToken(null);
    onLogout();
  }, [onLogout]);

  // Command Palette items
  const paletteCommands: CommandItem[] = useMemo(
    () => [
      ...visibleNav.map((item) => ({
        id: `nav-${item.id}`,
        label: `Go to ${item.label}`,
        group: 'Navigation' as const,
        shortcut: item.shortcut,
        keywords: item.id,
        onSelect: () => setActiveNav(item.id),
      })),
      {
        id: 'act-refresh',
        label: 'Refresh current view',
        group: 'Actions',
        keywords: 'reload sync fetch',
        onSelect: () => throttledRefresh(),
      },
      {
        id: 'act-sidebar',
        label: sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar',
        group: 'Actions',
        keywords: 'toggle navigation menu',
        onSelect: () => setSidebarCollapsed((c) => !c),
      },
      {
        id: 'act-shortcuts',
        label: 'View keyboard shortcuts',
        group: 'Actions',
        shortcut: '?',
        onSelect: () => setShortcutsOpen(true),
      },
      {
        id: 'act-logout',
        label: 'Sign out',
        group: 'Actions',
        onSelect: signOut,
      },
    ],
    [signOut, setActiveNav, setSidebarCollapsed, sidebarCollapsed, throttledRefresh, visibleNav],
  );

  function showInvoiceResult(result: { message: string; error?: boolean }) {
    setBannerError(result.error ? result.message : null);
    setBannerSuccess(result.error ? null : result.message);
    setInvoiceStatusFilter('ALL');
    setActiveNav('invoices');
  }

  async function handlePostTally(draft: DraftRecord) {
    if (!window.confirm(`Issue this invoice for ${draft.customer.name} (INR ${draft.grandTotal}) in TallyPrime?`)) return;
    setBannerError(null);
    setBannerSuccess(null);
    setDrafts(current => current.map(row => row.id === draft.id ? { ...row, status: 'POSTING' } : row));
    showInvoiceResult(await issueReviewedInvoice(draft));
    await loadSectionData('invoices');
  }

  async function handleGeneratePdf(draft: DraftRecord) {
    setBannerError(null);
    try {
      const res = await apiRequest<{ fileName: string }>(`/api/v1/invoices/drafts/${draft.id}/pdf`, { method: 'POST' });
      setBannerSuccess(`PDF generated: ${res.fileName}`);
      await loadSectionData('invoices');
    } catch (err) {
      setBannerError(err instanceof ApiClientError ? err.payload.userMessage : 'PDF generation failed.');
    }
  }

  async function handleDownloadPdf(draft: DraftRecord) {
    setBannerError(null);
    try {
      const token = getAccessToken();
      const res = await fetch(`${getBackendBaseUrl()}/api/v1/invoices/drafts/${draft.id}/pdf/download`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `INV_${draft.tallyVoucher?.voucherNumber ?? draft.id.slice(0, 8)}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch {
      setBannerError('Failed to download PDF.');
    }
  }

  // ── Filtered datasets & DataTable columns ───────────────────────────────────

  const filteredDrafts = useMemo(() => {
    return drafts.filter((d) => {
      if (activeNav === 'invoices' && invoiceStatusFilter !== 'ALL' && d.status !== invoiceStatusFilter) return false;
      if (invoiceSupplyFilter !== 'ALL' && d.supplyType !== invoiceSupplyFilter) return false;
      if (debouncedInvoiceSearch) {
        const matchCustomer = d.customer.name.toLowerCase().includes(debouncedInvoiceSearch);
        const matchItem = d.items.some((i) => i.productName.toLowerCase().includes(debouncedInvoiceSearch));
        const matchHash = d.contentHash.toLowerCase().includes(debouncedInvoiceSearch);
        if (!matchCustomer && !matchItem && !matchHash) return false;
      }
      return true;
    });
  }, [drafts, activeNav, invoiceStatusFilter, invoiceSupplyFilter, debouncedInvoiceSearch]);

  const filteredCustomers = useMemo(() => {
    if (customerStatusFilter === 'ALL') return customers;
    return customers.filter((c) => String(c.status) === customerStatusFilter);
  }, [customers, customerStatusFilter]);

  const stockGstRates = useMemo(() => [...new Set(products.flatMap(product => {
    const rawRate = product.gstRatePercent;
    if (typeof rawRate !== 'number' && (typeof rawRate !== 'string' || !rawRate.trim())) return [];
    const rate = Number(rawRate);
    return Number.isFinite(rate) && rate >= 0 ? [rate] : [];
  }))].sort((left, right) => left - right).map(String), [products]);
  const selectedGstRate = stockGstRates.includes(productGstFilter) ? productGstFilter : 'ALL';
  const filteredProducts = useMemo(() => {
    return products.filter(product =>
      (selectedGstRate === 'ALL' || (product.gstRatePercent != null && String(product.gstRatePercent).trim() !== '' && Number(product.gstRatePercent) === Number(selectedGstRate))) &&
      (!stockGroupFilter || String(product.category ?? 'Ungrouped') === stockGroupFilter));
  }, [products, selectedGstRate, stockGroupFilter]);
  const stockGroups = [...new Set(products.map(product => String(product.category ?? 'Ungrouped')))].sort();

  const filteredAuditLogs = useMemo(() => {
    if (auditActionFilter === 'ALL') return auditLogs;
    return auditLogs.filter((l) => String(l.action) === auditActionFilter);
  }, [auditLogs, auditActionFilter]);

  const customerColumns: DataTableColumn<Record<string, unknown>>[] = [
    {
      key: 'name',
      header: 'Name',
      sortable: true,
      sortValue: (c) => String(c.name),
      render: (c) => <span className="font-medium text-black">{String(c.name)}</span>,
    },
    {
      key: 'tallyLedgerId',
      header: 'Tally Ledger',
      sortable: true,
      sortValue: (c) => String(c.tallyLedgerId ?? ''),
      render: (c) => <span className="text-[#555555] tabular-nums text-[13px]">{String(c.tallyLedgerId ?? 'Unmapped')}</span>,
    },
    {
      key: 'state',
      header: 'State',
      sortable: true,
      sortValue: (c) => String(c.state),
      render: (c) => (
        <span>
          {String(c.state)} <span className="text-[#555555]">({String(c.stateCode)})</span>
        </span>
      ),
    },
    {
      key: 'gstin',
      header: 'GSTIN',
      render: (c) => <span className="tabular-nums text-xs">{String(c.gstin ?? 'Unregistered')}</span>,
    },
    {
      key: 'status',
      header: 'Status',
      sortable: true,
      sortValue: (c) => String(c.status),
      render: (c) => (
        <span className={`text-xs font-medium ${String(c.status) === 'ACTIVE' ? 'text-black' : 'text-[#555555]'}`}>
          {String(c.status)}
        </span>
      ),
    },
  ];

  const productColumns: DataTableColumn<Record<string, unknown>>[] = [
    {
      key: 'sku',
      header: 'SKU',
      sortable: true,
      sortValue: (p) => String(p.sku),
      render: (p) => <span className="tabular-nums text-[13px] text-[#555555]">{String(p.sku)}</span>,
    },
    {
      key: 'name',
      header: 'Product',
      sortable: true,
      sortValue: (p) => String(p.name),
      render: (p) => (
        <div>
          <div className="font-medium text-black">{String(p.name)}</div>
          {typeof p.description === 'string' && p.description && <div className="mt-0.5 text-xs text-muted-foreground">{p.description}</div>}
        </div>
      ),
    },
    {
      key: 'category',
      header: 'Stock group',
      sortable: true,
      sortValue: (p) => String(p.category ?? 'Ungrouped'),
      render: (p) => String(p.category ?? 'Ungrouped'),
    },
    {
      key: 'hsnCode',
      header: 'HSN Code',
      render: (p) => <span className="tabular-nums">{String(p.hsnCode)}</span>,
    },
    {
      key: 'purchasePrice',
      header: 'Standard Cost',
      sortable: true,
      sortValue: (p) => Number(p.purchasePrice),
      render: (p) => p.purchasePrice == null ? '—' : (
        <span className="tabular-nums">
          ₹{String(p.purchasePrice)}<span className="text-muted-foreground">/{String(p.unit)}</span>
        </span>
      ),
    },
    {
      key: 'sellingPrice',
      header: 'Selling Price',
      sortable: true,
      sortValue: (p) => Number(p.sellingPrice),
      render: (p) => (
        <span className="tabular-nums">
          ₹{String(p.sellingPrice)}<span className="text-[#555555]">/{String(p.unit)}</span>
        </span>
      ),
    },
    {
      key: 'gstRatePercent',
      header: 'GST Rate',
      sortable: true,
      sortValue: (p) => Number(p.gstRatePercent),
      render: (p) => (
        <span className="bg-[#01FF66]/20 text-black rounded px-2 py-0.5 text-xs font-medium tabular-nums">
          {String(p.gstRatePercent)}%
        </span>
      ),
    },
    {
      key: 'stockQuantity',
      header: 'Stock',
      sortable: true,
      sortValue: (p) => Number(p.stockQuantity),
      render: (p) => (
        <span className="tabular-nums">
          {String(p.stockQuantity)} {String(p.unit)}
        </span>
      ),
    },
  ];

  const auditColumns: DataTableColumn<Record<string, unknown>>[] = [
    {
      key: 'createdAt',
      header: 'Timestamp',
      sortable: true,
      sortValue: (l) => new Date(String(l.createdAt)).getTime(),
      render: (l) => (
        <span className="text-[#555555] tabular-nums text-xs">
          {new Date(String(l.createdAt)).toLocaleString('en-IN')}
        </span>
      ),
    },
    {
      key: 'action',
      header: 'Action',
      sortable: true,
      sortValue: (l) => String(l.action),
      render: (l) => <span className="font-medium text-black">{String(l.action)}</span>,
    },
    {
      key: 'entityType',
      header: 'Entity Type',
      sortable: true,
      sortValue: (l) => String(l.entityType),
      render: (l) => <span className="text-[#555555]">{String(l.entityType)}</span>,
    },
    {
      key: 'correlationId',
      header: 'Correlation ID',
      render: (l) => <span className="tabular-nums text-[13px] text-[#555555]">{String(l.correlationId ?? 'None')}</span>,
    },
  ];

  // ── Metric card ─────────────────────────────────────────────────────────────

  function MetricCard({
    label,
    value,
    numericValue,
    prefix = '',
    decimals = 0,
    icon: Icon,
  }: {
    label: string;
    value?: string | number;
    numericValue?: number;
    prefix?: string;
    decimals?: number;
    icon: typeof LayoutDashboard;
  }) {
    return (
      <div className="vox-metric vox-scroll-reveal">
        <div className="flex items-center justify-between gap-2">
          <div className="text-xs font-medium text-muted-foreground">{label}</div>
          <span className="vox-metric-icon shrink-0"><Icon className="size-4" aria-hidden="true" /></span>
        </div>
        <div className="vox-metric-value">
          {numericValue !== undefined ? <AnimeCounter value={numericValue} prefix={prefix} decimals={decimals} /> : value}
        </div>
      </div>
    );
  }

  // ── Render ──────────────────────────────────────────────────────────────────


  const activeNavLabel = NAV_ITEMS.find((n) => n.id === activeNav)?.label ?? 'VOXINVOICE';
  return (
    <div className="vox-app bg-background text-foreground flex overflow-hidden">
      {/* Command Palette & Shortcuts Modal */}
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} commands={paletteCommands} />
      <ShortcutsModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />

      {/* Workspace navigation */}
      <aside
        className={`${
          sidebarCollapsed ? 'w-[4.5rem]' : 'w-60'
        } vox-sidebar border-r border-border hidden lg:flex flex-col shrink-0 transition-[width] duration-200 motion-reduce:transition-none`}
      >
        <div className={`relative h-[4.25rem] px-3.5 border-b border-border flex items-center gap-2 ${sidebarCollapsed ? 'justify-center' : 'justify-between'}`}>
          <BrandWordmark iconOnly={sidebarCollapsed} />
          <button
            type="button"
            onClick={() => setSidebarCollapsed((c) => !c)}
            title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className={`p-1.5 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted cursor-pointer shrink-0 ${sidebarCollapsed ? 'absolute right-1 bottom-0.5 bg-card border border-border' : ''}`}
          >
            {sidebarCollapsed ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
          </button>
        </div>

        {/* Nav */}
        <nav aria-label="Main navigation" className="flex-1 overflow-y-auto py-2.5 px-2.5 space-y-0.5">
          {visibleNav.map((item) => {
            const Icon = item.icon;
            const active = activeNav === item.id;
            const group = item.id === 'audit' && user.role === 'ACCOUNTANT' ? 'Administration' : NAV_GROUPS[item.id];
            return (
              <div key={item.id}>
              {!sidebarCollapsed && group && <div className="vox-nav-caption">{group}</div>}
              <button
                type="button"
                title={sidebarCollapsed ? item.label : undefined}
                aria-label={item.label}
                aria-current={active ? 'page' : undefined}
                onClick={() => setActiveNav(item.id)}
                className={`vox-nav-link relative w-full flex items-center ${
                  sidebarCollapsed ? 'justify-center px-2' : 'gap-3 px-3'
                } min-h-9 py-2 rounded-lg text-[13px] font-medium cursor-pointer`}
              >
                {active && (
                  <motion.span
                    layoutId="activeNavPill"
                    transition={{ type: 'spring', stiffness: 380, damping: 32 }}
                    className="vox-nav-indicator absolute inset-0 rounded-lg"
                    aria-hidden="true"
                  />
                )}
                <Icon className="relative z-10 w-4 h-4 shrink-0" />
                {!sidebarCollapsed && <span className="relative z-10 truncate">{item.label}</span>}
              </button>
              </div>
            );
          })}
        </nav>

        {/* Footer */}
        <div className="p-2 border-t border-border space-y-1">
          {!sidebarCollapsed && (
            <button
              type="button"
              onClick={() => setShortcutsOpen(true)}
              className="vox-nav-link w-full flex items-center justify-between px-3 py-2 rounded-md text-xs cursor-pointer"
            >
              <span className="flex items-center gap-2.5">
                <Keyboard className="w-3.5 h-3.5" />
                Shortcuts
              </span>
              <kbd className="text-[10px] bg-muted px-1.5 py-0.5 rounded border border-border">?</kbd>
            </button>
          )}
          <button
            type="button"
            title={sidebarCollapsed ? 'Sign out' : undefined}
            aria-label="Sign out"
            onClick={signOut}
            className={`vox-nav-link w-full flex items-center ${
              sidebarCollapsed ? 'justify-center px-2' : 'gap-2.5 px-3'
            } py-2 rounded-md text-xs cursor-pointer`}
          >
            <LogOut className="w-3.5 h-3.5" />
            {!sidebarCollapsed && 'Sign out'}
          </button>
        </div>
      </aside>

      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <header className="vox-topbar min-h-14 px-3 sm:px-6 py-2 flex items-center justify-between gap-2 lg:gap-4 shrink-0">
          <div className="flex items-center gap-2 lg:gap-3 min-w-0">
            <MobileNavigation items={visibleNav} current={activeNav} onNavigate={setActiveNav} onSignOut={signOut} />
            <h1 className="font-display text-sm font-semibold text-foreground truncate sm:text-base">{activeNavLabel}</h1>
            {previewMode && <span className="vox-preview-flag hidden shrink-0 lg:inline">Design preview</span>}
          </div>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-3">
            <ThemeToggle theme={theme} onThemeChange={onThemeChange} />
            {activeNav !== 'voice' && (
              <button
                type="button"
                onClick={() => setActiveNav('voice')}
                aria-label="New Invoice"
                className="inline-flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-lg bg-primary hover:bg-primary/90 sm:px-3.5 py-1.5 text-xs font-semibold text-primary-foreground cursor-pointer transition-colors"
              >
                <Mic className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">New Invoice</span>
              </button>
            )}

            <div className="hidden md:flex items-center gap-2 pl-3 border-l border-border">
              <div className="vox-workspace-avatar size-9 rounded-full flex items-center justify-center text-xs font-bold shrink-0" aria-hidden="true">
                {user.fullName.charAt(0)}
              </div>
              <div className="hidden md:block leading-tight">
                <div className="text-xs font-medium text-foreground">{user.fullName}</div>
                <div className="text-[11px] text-muted-foreground capitalize">{user.role.toLowerCase()}</div>
              </div>
            </div>
          </div>
        </header>

        {phonePreview && <p className="vox-preview-status shrink-0 border-b border-border px-3 py-1.5 text-xs text-muted-foreground">
          {document.querySelector('meta[name="vox-phone-media-test"]') ? 'Sample data · Microphone and bill scanner test' : 'Sample data · Read-only phone preview'}
        </p>}
        <ScrollFeedback container={mainScrollRef} page={activeNav} />
        <SuccessToasts message={bannerSuccess} />
        <main ref={mainScrollRef} className="vox-workspace min-h-0 flex-1 overflow-y-auto">
          <motion.div key={activeNav} className="vox-page-content min-h-full"
            initial={reduceMotion ? false : { opacity: .88, y: 5 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: reduceMotion ? 0 : .2, ease: 'easeOut' }}>
          {/* Global banners */}
          <AnimatePresence>
            {bannerError && (
              <motion.div
                role="alert"
                initial={{ opacity: 0, y: -6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                className="mb-4 rounded-lg bg-red-500/10 border border-red-400/30 px-4 py-3 text-sm text-red-200 flex items-center gap-2.5"
              >
                <AlertCircle className="w-4 h-4 shrink-0 text-red-600" />
                {bannerError}
              </motion.div>
            )}
          </AnimatePresence>

        {/* ── Voice Workspace ── */}
        {activeNav === 'voice' && (
          <VoiceWorkspace
            canSetPrices
            previewMode={previewMode}
            canSaveVocabulary={!previewMode && (user.role === 'OWNER' || user.role === 'ACCOUNTANT')}
            onDraftCreated={showInvoiceResult}
          />
        )}

        {/* ── Handwritten Bill Scanner ── */}
        {activeNav === 'bill-scanner' && (
          <BillScannerWorkspace
            previewMode={previewMode} onDraftSubmitted={showInvoiceResult}
          />
        )}

        {/* ── Dashboard ── */}
        {activeNav === 'dashboard' && (
          <div className="space-y-5">
            <SectionHeader
              title="Dashboard"
              subtitle="Today’s billing activity and TallyPrime connection."
              action={
                <ActionBtn onClick={throttledRefresh} variant="secondary">
                  <span className="inline-flex items-center gap-1.5">
                    <RefreshCw className={`size-3.5 ${loading ? 'motion-safe:animate-spin' : ''}`} aria-hidden="true" />
                    Refresh
                  </span>
                </ActionBtn>
              }
            />

            <section className="vox-dashboard-hero" aria-labelledby="new-invoice-heading">
              <div>
                <div className="vox-editorial-label"><span aria-hidden="true" /> GST invoicing</div>
                <h3 id="new-invoice-heading">Create an invoice</h3>
                <p>Start with a voice command, typed details or a bill. Check the draft before issuing it.</p>
                <div className="mt-5 flex flex-wrap gap-2">
                  <button type="button" className="vox-hero-button" data-emphasis="true" onClick={() => setActiveNav('voice')}>
                    <Mic className="size-4" aria-hidden="true" /> Start an invoice <ArrowRight className="size-4" aria-hidden="true" />
                  </button>
                  <button type="button" className="vox-hero-button" onClick={() => setActiveNav('bill-scanner')}>
                    <ScanLine className="size-4" aria-hidden="true" /> Scan a bill
                  </button>
                </div>
              </div>
              <button type="button" className="vox-connection-card" onClick={() => setActiveNav('tally')}>
                <span className="flex items-center justify-between gap-3">
                  <span className="inline-flex items-center gap-2 text-sm font-semibold"><Link2 className="size-4" aria-hidden="true" /> TallyPrime connector</span>
                  <ArrowRight className="size-4 shrink-0" aria-hidden="true" />
                </span>
                <span className="vox-connection-state inline-flex items-center gap-2 text-sm">
                  <span className="vox-connection-dot" data-online={!phonePreview && summary ? Boolean(summary.connectorOnline) : 'pending'} aria-hidden="true" />
                  {phonePreview ? 'Sample preview' : summary ? summary.connectorOnline ? 'Connected' : 'Disconnected' : loading ? 'Checking connection…' : 'Connection status unavailable'}
                </span>
              </button>
            </section>

            <section aria-label="Today's activity" aria-busy={loading}>
              <div className="grid grid-cols-2 gap-2.5 sm:gap-3 xl:grid-cols-4">
                {loading && !summary ? Array.from({ length: 4 }, (_, index) => <MetricCardSkeleton key={index} />) : (
                  <>
                    <MetricCard label="Invoices today" icon={FileText} numericValue={summary ? Number(summary.totalInvoicesToday ?? 0) : undefined} value="—" />
                    <MetricCard label="Sales today" icon={IndianRupee} numericValue={summary ? Number(summary.totalSalesToday ?? 0) : undefined} value="—" prefix="₹" decimals={2} />
                    <MetricCard label="Ready for review" icon={CheckSquare} numericValue={summary ? summary.pendingApprovals : undefined} value="—" />
                    <MetricCard label="Needs attention" icon={AlertCircle} numericValue={summary ? summary.failedTransactions : undefined} value="—" />
                  </>
                )}
              </div>
            </section>

            {user.role === 'OWNER' && <SalesOverview refreshKey={summary} />}

            <div className="vox-dashboard-records">
              <section className="rounded-xl border border-border bg-card vox-scroll-reveal" aria-labelledby="recent-invoices-heading">
                <div className="flex items-center justify-between gap-3 p-4">
                  <h3 id="recent-invoices-heading" className="text-sm font-semibold">Recent invoices</h3>
                  <button type="button" onClick={() => setActiveNav('invoices')}
                    className="inline-flex min-h-9 items-center gap-1.5 text-xs font-medium text-primary cursor-pointer hover:underline">
                    View all <ArrowRight className="size-3.5" aria-hidden="true" />
                  </button>
                </div>
                {summary?.recentInvoices?.length ? (
                  <ul className="divide-y divide-border border-t border-border">
                    {summary.recentInvoices.slice(0, 4).map(invoice => (
                      <li key={invoice.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3">
                        <div className="min-w-0">
                          <div className="text-sm font-medium">{invoice.customer.name}</div>
                          <div className="mt-0.5 text-xs text-muted-foreground">
                            {invoice.tallyVoucher?.voucherNumber ? `Voucher ${invoice.tallyVoucher.voucherNumber}` : new Date(invoice.createdAt).toLocaleDateString('en-IN')}
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <StatusBadge status={invoice.tallyVoucher?.verificationStatus === 'VERIFIED' ? 'VERIFIED' : invoice.status} />
                          <span className="tabular-nums text-sm font-semibold">{recentInvoiceAmount.format(Number(invoice.grandTotal))}</span>
                        </div>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="border-t border-border px-4 py-5 text-sm text-muted-foreground">
                    {summary ? 'Invoices will appear here after you save or issue them.' : loading ? 'Loading invoices…' : 'Invoice history is unavailable.'}
                  </p>
                )}
              </section>
              {inventoryAlertPanel}
              <section className="vox-dashboard-links vox-scroll-reveal" aria-label="Billing records">
              <button type="button" className="vox-dashboard-link" onClick={() => setActiveNav('invoices')}>
                <span className="vox-metric-icon"><FileText className="size-4" aria-hidden="true" /></span>
                <span><span className="block text-sm font-semibold">Invoice history</span><span className="block text-xs text-muted-foreground mt-0.5">Review drafts, voucher numbers and PDFs</span></span>
                <ArrowRight className="size-4 text-muted-foreground" aria-hidden="true" />
              </button>
              <button type="button" className="vox-dashboard-link" onClick={() => setActiveNav('products')}>
                <span className="vox-metric-icon"><Package className="size-4" aria-hidden="true" /></span>
                <span><span className="block text-sm font-semibold">Product catalogue</span><span className="block text-xs text-muted-foreground mt-0.5">Check stock, HSN codes and GST rates</span></span>
                <ArrowRight className="size-4 text-muted-foreground" aria-hidden="true" />
              </button>
              </section>
            </div>
          </div>
        )}

        {/* All Invoices */}
        {activeNav === 'invoices' && (
          <div className="space-y-5 max-w-5xl">
            <SectionHeader
              title="All Invoices"
              subtitle="Review drafts and find verified TallyPrime invoices"
              action={
                <div className="flex flex-wrap gap-2">
                  <ActionBtn onClick={() => setActiveNav('voice')} variant="secondary">Invoice by mobile number</ActionBtn>
                  <ActionBtn onClick={throttledRefresh} variant="secondary">
                    <span className="inline-flex items-center gap-1.5">
                      <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                      Refresh
                    </span>
                  </ActionBtn>
                </div>
              }
            />

            {/* Advanced Filter Bar */}
            <div className="flex flex-wrap items-center gap-2.5">
              <input
                type="text"
                value={invoiceSearch}
                maxLength={160}
                onChange={(e) => setInvoiceSearch(e.target.value)}
                aria-label="Filter invoices by customer, product, or hash"
                placeholder="Filter by customer, product, or hash…"
                className="basis-full min-w-0 rounded-xl bg-white border border-[#eeeeee] px-3.5 py-2 text-xs text-black placeholder:text-[#979797] focus-visible:outline-2 focus-visible:outline-black sm:max-w-sm sm:flex-1"
              />
              {activeNav === 'invoices' && (
                <select
                  value={invoiceStatusFilter}
                  onChange={(e) => setInvoiceStatusFilter(e.target.value)}
                  aria-label="Filter by status"
                  className="rounded-xl bg-white border border-[#eeeeee] px-3 py-2 text-xs text-black focus:outline-none focus:border-black"
                >
                  <option value="ALL">All statuses</option>
                  <option value="DRAFT">Buyer details needed</option>
                  <option value="PENDING_APPROVAL">Ready to issue</option>
                  <option value="POSTED">Posted</option>
                  <option value="FAILED">Posting rejected</option>
                  <option value="POSTING_UNKNOWN">Awaiting Tally confirmation</option>
                  <option value="REJECTED">Rejected</option>
                </select>
              )}
              <select
                value={invoiceSupplyFilter}
                onChange={(e) => setInvoiceSupplyFilter(e.target.value)}
                aria-label="Filter by supply type"
                className="rounded-xl bg-white border border-[#eeeeee] px-3 py-2 text-xs text-black focus:outline-none focus:border-black"
              >
                <option value="ALL">All supply types</option>
                <option value="INTRA_STATE">Intra-state (CGST+SGST)</option>
                <option value="INTER_STATE">Inter-state (IGST)</option>
              </select>
            </div>

            {/* List or Skeleton */}
            {loading && drafts.length === 0 ? (
              <ListCardSkeleton count={3} />
            ) : (
              <div className="space-y-3">
                {filteredDrafts.map((d) => {
                  const missingPrices = awaitsOwnerPrices(d);
                  const editingPrices = editingPricesId === d.id;
                  return (
                    <motion.div
                      key={d.id}
                      data-draft-id={d.id}
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      className="vox-glass-bubble bg-card border rounded-xl p-4 sm:p-5 border-border"
                    >
                      <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
                        <div className="flex items-start gap-3 min-w-0">
                          <div className="space-y-1.5 min-w-0">
                            <div className="flex items-center gap-2.5 flex-wrap">
                              <span className="font-semibold text-foreground">{d.customer.name}</span>
                              <StatusBadge status={d.tallyVoucher?.verificationStatus === 'VERIFIED' ? 'VERIFIED' : d.status === 'DRAFT' ? 'Buyer review' : d.status === 'PENDING_APPROVAL' && missingPrices ? 'Selling price needed' : d.status} />
                            </div>
                            <div className="text-xs text-[#555555]">
                              {d.items.map((i) => `${i.quantity} ${i.unit} ${i.productName}`).join(' · ')}
                            </div>
                            {d.status === 'PENDING_APPROVAL' && !d.customer.tallyLedgerId && d.customer.billingAddress && (
                              <div className="text-xs text-[#555555]">{d.customer.billingAddress} · {d.customer.state}</div>
                            )}
                            <div className="text-xs text-muted-foreground tabular-nums">
                              {new Date(d.createdAt).toLocaleString('en-IN')} · {d.supplyType === 'INTRA_STATE' ? 'Intra-state' : d.supplyType === 'INTER_STATE' ? 'Inter-state' : d.supplyType}
                              {d.tallyVoucher?.voucherNumber && <span className="text-foreground"> · Voucher {d.tallyVoucher.voucherNumber}</span>}
                            </div>
                            <details className="text-xs text-muted-foreground">
                              <summary className="cursor-pointer">Integrity reference</summary>
                              <span className="select-all break-all">Version {d.version} · {d.contentHash}</span>
                            </details>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                          <div className="text-xl font-bold tabular-nums text-black">
                            {d.status === 'DRAFT' && <span className="mr-1 text-xs font-medium text-muted-foreground">Est.</span>}
                            {missingPrices ? 'Price pending' : `₹${Number(d.grandTotal).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`}
                          </div>

                          {d.status === 'DRAFT' && (
                            d.customer.status === 'ACTIVE' ?
                              <ActionBtn onClick={() => { void (async () => {
                                setBannerError(null);
                                try {
                                  await apiRequest(`/api/v1/invoices/drafts/${d.id}`, { method: 'PUT', body: '{}' });
                                  setBannerSuccess('Invoice updated and ready to review.');
                                  setActiveNav('invoices');
                                  await loadSectionData('invoices');
                                } catch (error) {
                                  setBannerError(error instanceof ApiClientError ? error.payload.userMessage : 'Could not recalculate this draft.');
                                }
                              })(); }}>Recalculate invoice</ActionBtn> : d.customer.tallyLedgerId ?
                              <ActionBtn variant="secondary" onClick={() => setActiveNav('customers')}>Complete buyer details</ActionBtn> :
                              <ActionBtn variant="secondary" onClick={() => setEditingBuyerId(editingBuyerId === d.id ? null : d.id)}>
                                {editingBuyerId === d.id ? 'Cancel buyer edit' : 'Complete buyer details'}
                              </ActionBtn>
                          )}
                          {['PENDING_APPROVAL', 'APPROVED', 'FAILED'].includes(d.status) && (
                            <>
                              {d.usesOwnerPricing && <ActionBtn variant="secondary" onClick={() => setEditingPricesId(editingPrices ? null : d.id)}>
                                {editingPrices ? 'Cancel price edit' : missingPrices ? 'Set selling prices' : 'Edit selling prices'}
                              </ActionBtn>}
                              {!previewMode && <ActionBtn onClick={() => void handlePostTally(d)} disabled={Boolean(missingPrices) || editingPrices}>
                                {d.status === 'FAILED' ? 'Retry issuing invoice' : 'Issue invoice'}
                              </ActionBtn>}
                            </>
                          )}

                          {['POSTING', 'POSTING_UNKNOWN'].includes(d.status) && (
                            <ActionBtn variant="secondary" onClick={() => { void (async () => {
                              try {
                                const result = await apiRequest<IssuanceResponse>(`/api/v1/invoices/drafts/${d.id}/reconcile`, { method: 'POST' });
                                if (result.pdf) setBannerSuccess('Invoice verified and ready to download.');
                                else setBannerError(result.pdfWarning ?? 'The PDF is pending. Check All Invoices.');
                                await loadSectionData(activeNav);
                              } catch (err) { setBannerError(err instanceof ApiClientError ? err.payload.userMessage : 'Reconciliation failed. Try again when Tally is available.'); }
                            })(); }}>Check existing Tally voucher</ActionBtn>
                          )}
                          {d.status === 'POSTED' && (
                            <>
                              {d.hasPdf ? (
                                <ActionBtn onClick={() => void handleDownloadPdf(d)} variant="secondary">
                                  Download PDF
                                </ActionBtn>
                              ) : (
                                <ActionBtn onClick={() => void handleGeneratePdf(d)} variant="secondary">
                                  Generate PDF
                                </ActionBtn>
                              )}
                            </>
                          )}
                        </div>
                      </div>
                      {['PENDING_APPROVAL', 'APPROVED', 'FAILED'].includes(d.status) && d.usesOwnerPricing && editingPrices && (
                        <OwnerInvoicePrices key={`${d.id}:${d.version}`} draft={d} onSaved={updated => {
                          setDrafts(current => current.map(item => item.id === updated.id ? updated : item));
                          setEditingPricesId(null);
                          setBannerSuccess('Prices saved. Review the total before issuing.');
                        }} />
                      )}
                      {d.status === 'DRAFT' && d.customer.status !== 'ACTIVE' && !d.customer.tallyLedgerId && editingBuyerId === d.id && (
                        <DraftBuyerDetails key={`${d.id}:${d.version}`} draft={d} onSaved={() => {
                          setEditingBuyerId(null);
                          setBannerSuccess('Buyer details saved. The invoice is ready to review.');
                          setActiveNav('invoices');
                          void loadSectionData('invoices');
                        }} />
                      )}
                    </motion.div>
                  );
                })}

                {filteredDrafts.length === 0 && (
                  <EmptyState
                    message="No invoices match your filter."
                    action={
                      <ActionBtn onClick={() => setActiveNav('voice')} variant="primary">
                        Create Invoice via Voice
                      </ActionBtn>
                    }
                  />
                )}
              </div>
            )}
            {nextInvoicePage && !loading && (
              <ActionBtn variant="secondary" onClick={() => void loadSectionData(activeNav, nextInvoicePage)}>Show more invoices</ActionBtn>
            )}
          </div>
        )}

        {/* ── Customers (Reusable DataTable + Advanced Filtering) ── */}
        {activeNav === 'customers' && (
          <div className="max-w-5xl">
            <SectionHeader title="Customers" subtitle="Verified customer master linked to TallyPrime ledgers" />
            {user.role !== 'STAFF' && <MasterEditor kind="customers" records={customers} onSaved={() => { void loadSectionData('customers'); }} />}
            <DataTable
              data={filteredCustomers}
              columns={customerColumns}
              getRowId={(c) => String(c.id)}
              loading={loading && customers.length === 0}
              searchPlaceholder="Search customers by name, state, or GSTIN…"
              searchFilter={(c, q) =>
                String(c.name).toLowerCase().includes(q) ||
                String(c.state).toLowerCase().includes(q) ||
                String(c.gstin ?? '').toLowerCase().includes(q)
              }
              filterBar={
                <select
                  value={customerStatusFilter}
                  onChange={(e) => setCustomerStatusFilter(e.target.value)}
                  aria-label="Filter customer status"
                  className="rounded-xl bg-white border border-[#eeeeee] px-3 py-2 text-xs text-black focus:outline-none focus:border-black"
                >
                  <option value="ALL">All statuses</option>
                  <option value="ACTIVE">Active</option>
                  <option value="INACTIVE">Inactive</option>
                  <option value="UNVERIFIED">Billing details needed</option>
                </select>
              }
              emptyTitle="No customers found. Run Tally sync to import."
            />
          </div>
        )}

        {/* ── Products (Reusable DataTable + Advanced Filtering) ── */}
        {activeNav === 'products' && (
          <div className="max-w-5xl">
            <SectionHeader title="Products & Inventory" subtitle="Stock items with GST rates from verified masters" />
            {inventoryAlertPanel}
            {user.role !== 'STAFF' && !previewMode && <StockItemsEditor records={products} canSetThreshold={user.role === 'OWNER'}
              onSaved={() => { void loadSectionData('products'); setInventoryRevision(revision => revision + 1); }} />}
            <DataTable
              data={filteredProducts}
              columns={productColumns}
              getRowId={(p) => String(p.id)}
              loading={loading && products.length === 0}
              searchPlaceholder="Search products by SKU, name, or HSN…"
              searchFilter={(p, q) =>
                String(p.sku).toLowerCase().includes(q) ||
                String(p.name).toLowerCase().includes(q) ||
                String(p.hsnCode).toLowerCase().includes(q)
              }
              filterBar={
                <div className="flex flex-wrap gap-2">
                <select value={stockGroupFilter} onChange={event => setStockGroupFilter(event.target.value)} aria-label="Filter by stock group"
                  className="rounded-xl bg-white border border-[#eeeeee] px-3 py-2 text-xs text-black">
                  <option value="">All stock groups</option>
                  {stockGroups.map(group => <option key={group} value={group}>{group}</option>)}
                </select>
                <select
                  value={selectedGstRate}
                  onChange={(e) => setProductGstFilter(e.target.value)}
                  aria-label="Filter by GST rate"
                  className="rounded-xl bg-white border border-[#eeeeee] px-3 py-2 text-xs text-black focus:outline-none focus:border-black"
                >
                  <option value="ALL">All GST rates</option>
                  {stockGstRates.map(rate => <option key={rate} value={rate}>{rate}% GST</option>)}
                </select>
                </div>
              }
              emptyTitle="No products found. Add items or sync from TallyPrime."
            />
          </div>
        )}

        {/* ── TallyPrime Integration ── */}
        {activeNav === 'tally' && (
          <div className="max-w-2xl">
            <SectionHeader title="TallyPrime Integration" subtitle={phonePreview ? 'Sample workspace' : localTallyPreview ? 'Read-only stock access from this PC' : 'Secure local connector status and configuration'}
              action={(!previewMode || localTallyPreview) && user.role !== 'STAFF' && <ActionBtn variant="secondary" disabled={syncingTally} onClick={() => { void (async () => {
                setSyncingTally(true);
                setBannerError(null);
                setBannerSuccess(null);
                try {
                  const stock = await apiRequest<NonNullable<typeof liveStock>>('/api/v1/products/sync-tally', { method: 'POST' });
                  setLiveStock(stock);
                  if (localTallyPreview) {
                    setBannerSuccess(`Read ${stock.groups.reduce((sum, group) => sum + group.items.length, 0)} stock item(s) from TallyPrime.`);
                  } else {
                    const customers = await apiRequest<{ syncedCount: number; needsReview?: number }>('/api/v1/customers/sync-tally', { method: 'POST' });
                    setBannerSuccess(`Imported ${customers.syncedCount} customer(s) and ${stock.syncedCount} stock item(s).${customers.needsReview ? ` Add billing details for ${customers.needsReview} customer(s) in Customers.` : ''}`);
                  }
                } catch (error) {
                  setBannerError(error instanceof ApiClientError ? error.payload.userMessage : 'TallyPrime sync failed.');
                } finally {
                  setSyncingTally(false);
                }
              })(); }}>{syncingTally ? 'Refreshing…' : localTallyPreview ? 'Refresh stock' : 'Refresh Tally masters'}</ActionBtn>} />
            {tallyConnection?.companyCountry && tallyConnection.companyCountry.toLowerCase() !== 'india' && (
              <p role="status" className="mb-5 rounded-xl border border-border bg-card p-4 text-sm">
                VoxInvoice detected a company in {tallyConnection.companyCountry}. TallyPrime invoice and master writes currently use Indian GST and are unavailable for this company.
              </p>
            )}
            {!previewMode && user.role === 'OWNER' && tallyStatus && !localLiveTally && (
              <TallyConnectorRegistration key={user.id} companyName={typeof tallyStatus?.expectedCompanyName === 'string' ? tallyStatus.expectedCompanyName : tallyConnection?.expectedCompanyName} />
            )}
            {!previewMode && user.role === 'OWNER' && tallyStatus?.connectorOnline === true &&
              (!tallyConnection?.companyCountry || tallyConnection.companyCountry.toLowerCase() === 'india') && (
              <div className="mb-5 rounded-xl border border-border p-4">
                <p className="mb-3 text-sm text-muted-foreground">Set up the Sales, GST and adjustment ledgers used when saving invoices.</p>
                <ActionBtn disabled={settingUpPosting} onClick={() => { void (async () => {
                  if (!window.confirm('Create any missing Sales, GST and invoice adjustment ledgers in the connected TallyPrime company?')) return;
                  setSettingUpPosting(true);
                  setBannerError(null);
                  setBannerSuccess(null);
                  try {
                    const result = await apiRequest<{ companyName: string; created: string[] }>('/api/v1/tally/setup-posting', { method: 'POST' });
                    setBannerSuccess(`${result.companyName}: posting ledgers verified. ${result.created.length} created.`);
                  } catch (error) {
                    setBannerError(error instanceof ApiClientError ? error.payload.userMessage : 'TallyPrime could not confirm posting setup.');
                  } finally {
                    setSettingUpPosting(false);
                  }
                })(); }}> {settingUpPosting ? 'Checking ledgers…' : 'Set up posting ledgers'}</ActionBtn>
              </div>
            )}
            {liveStock && <section className="mb-5 rounded-xl border border-border p-4">
              <h3 className="font-semibold">{liveStock.companyName} stock groups</h3>
              <p className="mt-1 text-xs text-muted-foreground">{liveStock.syncedCount} ready for invoicing. Items missing stock details are listed for review.</p>
              {liveStock.groups.map(({ group, items }) => <details key={group} open={liveStock.groups.length === 1} className="mt-2">
                <summary className="cursor-pointer">{group} ({items.length})</summary>
                <ul className="ml-5 mt-1 list-disc text-sm">{items.map((name, i) => <li key={i}>
                  {name}{liveStock.skipped.includes(name) && <span className="text-muted-foreground"> · Review {liveStock.issues[name]?.join(', ') || 'stock details'}</span>}
                </li>)}</ul>
              </details>)}
            </section>}
            {phonePreview ? (
              <div className="rounded-xl border border-border bg-card p-5">
                <h3 className="font-semibold">Sample preview</h3>
                <p className="mt-1 text-sm text-muted-foreground">The signed-in VoxInvoice workspace shows your live TallyPrime connection and company.</p>
              </div>
            ) : loading && !tallyStatus ? (
              <ListCardSkeleton count={3} />
            ) : (
              <div className="space-y-4">
                {[
                  ...(!localTallyPreview && !localLiveTally ? [{
                    label: 'Outbound Connector',
                    value: tallyStatus?.connectorOnline ? 'Connected (Outbound WSS)' : 'Disconnected',
                    ok: Boolean(tallyStatus?.connectorOnline),
                    icon: Wifi,
                    detail: 'Connector initiates secure outbound connection with no inbound port exposed.',
                  }] : []),
                  ...(localLiveTally ? [{
                    label: 'Local Connector',
                    value: localCompanyVerified ? 'Connected and verified' : 'Company connection needs attention',
                    ok: localCompanyVerified,
                    icon: Wifi,
                    detail: 'VoxInvoice checks TallyPrime and the configured company on this PC.',
                  }] : []),
                  {
                    label: 'TallyPrime Availability',
                    value: tallyConnection?.isTallyAvailable
                      ? 'Responding at 127.0.0.1:9000'
                      : 'Not detected',
                    ok: Boolean(tallyConnection?.isTallyAvailable),
                    icon: Zap,
                    detail: tallyConnection?.isEducationalMode
                      ? 'Educational Mode is active. Voucher dates are restricted until a licence is activated.'
                      : 'TallyPrime must be running with Acts as Both Client and Server and XML enabled.',
                  },
                  {
                    label: 'Loaded Company',
                    value: [tallyConnection?.loadedCompanyName, tallyConnection?.companyCountry].filter(Boolean).join(' · ') || 'N/A',
                    ok: localLiveTally ? localCompanyVerified : Boolean(tallyConnection?.loadedCompanyName),
                    icon: TrendingUp,
                    detail: localTallyPreview ? 'This preview reads stock from the selected local company.' : 'The connector checks this company before importing or posting.',
                  },
                ].map((row) => {
                  const Icon = row.icon;
                  return (
                    <div key={row.label} className="bg-white border border-[#eeeeee] rounded-2xl p-5 flex items-start gap-4">
                      <div
                        className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                          row.ok ? 'bg-[#01FF66]/20' : 'bg-amber-600/15'
                        }`}
                      >
                        <Icon className={`w-4.5 h-4.5 ${row.ok ? 'text-black' : 'text-amber-700'}`} />
                      </div>
                      <div>
                        <div className="text-xs text-[#555555] font-medium">{row.label}</div>
                        <div className="text-sm font-semibold mt-0.5 text-black">{row.value}</div>
                        <div className="text-xs text-[#555555] mt-1">{row.detail}</div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}


        {/* ── Users & Roles ── */}
        {activeNav === 'users' && (
          <div className="max-w-2xl">
            <SectionHeader
              title="Users & Roles"
              subtitle="Accounts and permissions"
            />
            {user.role === 'OWNER' && <MasterEditor kind="users" records={usersList} onSaved={() => { void loadSectionData('users'); }} />}
            {user.role !== 'OWNER' ? (
              <div className="bg-white border border-[#eeeeee] rounded-2xl p-6 text-sm text-[#555555]">
                Owner access required to manage users.
              </div>
            ) : (
              <DataTable data={usersList} getRowId={user => String(user.id)}
                loading={loading && usersList.length === 0} searchable={false} emptyTitle="No users found."
                columns={[
                  { key: 'name', header: 'Name', render: user => <span className="font-medium">{String(user.fullName)}</span> },
                  { key: 'email', header: 'Email', render: user => <span className="break-all">{String(user.email)}</span> },
                  { key: 'role', header: 'Role', render: user => <span className="rounded bg-[#01FF66]/20 px-2 py-0.5 text-xs font-medium text-black">{String(user.roleName)}</span> },
                  { key: 'status', header: 'Status', render: user => user.isActive === false ? 'INACTIVE' : 'ACTIVE' },
                ]} />
            )}
          </div>
        )}

        {/* ── Audit Logs (Reusable DataTable + Filter) ── */}
        {activeNav === 'audit' && (
          <div className="max-w-5xl">
            <SectionHeader title="Audit Logs" subtitle="Immutable record of all financial and access events" />
            <DataTable
              data={filteredAuditLogs}
              columns={auditColumns}
              getRowId={(l) => String(l.id)}
              loading={loading && auditLogs.length === 0}
              searchPlaceholder="Search by action, entity type, or correlation ID…"
              searchFilter={(l, q) =>
                String(l.action).toLowerCase().includes(q) ||
                String(l.entityType).toLowerCase().includes(q) ||
                String(l.correlationId ?? '').toLowerCase().includes(q)
              }
              filterBar={
                <select
                  value={auditActionFilter}
                  onChange={(e) => setAuditActionFilter(e.target.value)}
                  aria-label="Filter audit action"
                  className="rounded-xl bg-white border border-[#eeeeee] px-3 py-2 text-xs text-black focus:outline-none focus:border-black"
                >
                  <option value="ALL">All actions</option>
                  {Array.from(new Set(auditLogs.map((l) => String(l.action)))).map((action) => (
                    <option key={action} value={action}>
                      {action}
                    </option>
                  ))}
                </select>
              }
              emptyTitle="No audit events recorded yet."
            />
          </div>
        )}

        {/* ── Security & Privacy ── */}
        {activeNav === 'security' && (
          <div className="max-w-2xl">
            <SectionHeader title="Security & Privacy" subtitle="Security capabilities — verify deployment configuration before use" />
            <ComplianceSettings />
            {!previewMode && <SarvamSettings />}
            <PrivacyRequests />
            <div className="space-y-3">
              {[
                {
                  icon: Shield,
                  title: 'Audio processing and storage',
                  desc: 'VOXINVOICE processes audio uploads in memory. Cloud transcription sends recordings to the configured provider and is subject to its data terms.',
                },
                {
                  icon: Lock,
                  title: 'Version-checked invoice issuance',
                  desc: 'Issuing an invoice confirms the reviewed draft version. Changes require a fresh review.',
                },
                {
                  icon: Link2,
                  title: 'TallyPrime loopback isolation',
                  desc: 'TallyPrime XML traffic stays on loopback. A remote backend uses an authenticated outbound connector.',
                },
                {
                  icon: UserCheck,
                  title: 'Role-based access control (RBAC)',
                  desc: 'OWNER, ACCOUNTANT, STAFF roles with strict per-endpoint permission enforcement. MFA (TOTP) supported for Owner accounts.',
                },
                {
                  icon: Activity,
                  title: 'Audit trail',
                  desc: 'The application logs actions such as draft changes, TallyPrime posting and cloud-processing authorisation. The runtime cannot edit audit entries.',
                },
              ].map((item) => {
                const Icon = item.icon;
                return (
                  <div key={item.title} className="vox-glass-bubble bg-white border border-[#eeeeee] rounded-2xl p-5 flex items-start gap-4">
                    <div className="w-9 h-9 rounded-xl bg-[#01FF66]/20 flex items-center justify-center shrink-0">
                      <Icon className="w-4 h-4 text-black" />
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold text-black">{item.title}</span>
                        <span className="text-[10px] font-bold text-black bg-[#01FF66]/20 rounded px-1.5">CAPABILITY</span>
                      </div>
                      <div className="text-xs text-[#555555] mt-1 leading-relaxed">{item.desc}</div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* ── System Settings (Smart Validation + Autosave) ── */}
        {activeNav === 'settings' && user.role === 'OWNER' && (
          <div className="max-w-lg">
            <SectionHeader title="System Settings" subtitle="Connection and environment configuration" />
            <div className="bg-white border border-[#eeeeee] rounded-2xl p-6 space-y-5">
              <div>
                <div className="flex items-center justify-between mb-2">
                  <label htmlFor="settings-backend-url" className="block text-xs font-semibold text-[#555555]">
                    Central Backend URL
                  </label>
                  <span className="text-[11px] text-[#555555]">
                    {urlAutosaveStatus === 'saving'
                      ? 'Saving draft…'
                      : urlAutosaveStatus === 'saved'
                        ? 'Draft saved'
                        : ''}
                  </span>
                </div>
                <input
                  id="settings-backend-url"
                  type="url"
                  value={backendUrlInput}
                  onChange={(e) => setBackendUrlInput(e.target.value)}
                  className={`w-full rounded-xl bg-[#F9F9F9] border px-4 py-2.5 text-sm text-black focus:outline-none transition-colors ${
                    urlValidationError
                      ? 'border-red-400/60 focus:border-red-400'
                      : 'border-[#eeeeee] focus:border-black'
                  }`}
                />
                {urlValidationError ? (
                  <p className="text-xs text-red-300 mt-1.5">{urlValidationError}</p>
                ) : (
                  <p className="text-xs text-[#555555] mt-1.5">
                    The URL of the VOXINVOICE backend API (e.g. http://127.0.0.1:4000).
                  </p>
                )}
              </div>
              <button
                type="button"
                disabled={Boolean(urlValidationError)}
                onClick={() => {
                  try {
                    const changed = backendUrlInput.trim().replace(/\/+$/, '') !== getBackendBaseUrl();
                    setBackendBaseUrl(backendUrlInput.trim());
                    if (changed) onLogout();
                    else setBannerSuccess('Backend URL saved.');
                  } catch (err) { setBannerError(err instanceof Error ? err.message : 'Invalid server URL.'); }
                }}
                className="rounded-md bg-black hover:bg-[#1d1d1d] disabled:opacity-40 disabled:cursor-not-allowed px-5 py-2 text-sm font-semibold text-white cursor-pointer transition-colors"
              >
                Save endpoint
              </button>

              <div className="border-t border-[#eeeeee] pt-4">
                <div className="text-xs font-semibold text-[#555555] mb-3">Environment</div>
                <div className="space-y-2">
                  {[
                    { key: 'STT Provider', value: String(systemStatus?.sttProvider ?? 'Loading…') },
                    { key: 'LLM Provider', value: 'Configured on the server' },
                    { key: 'TallyPrime', value: '127.0.0.1:9000' },
                    { key: 'Build', value: previewMode ? 'Preview (in-memory DB)' : 'Standard backend' },
                  ].map(({ key, value }) => (
                    <div key={key} className="flex items-start justify-between text-xs gap-4">
                      <span className="text-[#555555] shrink-0">{key}</span>
                      <span className="text-black text-right font-mono">{value}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}
        </motion.div>
      </main>
      </div>
    </div>
  );
}
