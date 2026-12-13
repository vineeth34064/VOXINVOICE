import { useEffect, useState } from 'react';
import { apiRequest } from '../api/client';

type CloudPurpose = 'transcription' | 'interpretation' | 'scan';
interface Notice {
  version: string;
  providers: Record<CloudPurpose, string | null>;
  cloudEnabled: boolean;
  geminiPaidProjectConfirmed: boolean;
  geminiFreeMediaNotice?: string | null;
  defaultSpeechLanguage?: 'auto' | 'kn-IN';
  contactEmail: string | null;
}

const purposes: Record<CloudPurpose, string> = {
  transcription: 'Your recording may include names and background speech. It is processed to produce a transcript.',
  interpretation: 'Command text, including buyer names and order details, is processed to identify invoice fields.',
  scan: 'The entire image or PDF, including names, addresses, GSTINs and order details, is processed to extract invoice fields.',
};

export function useCloudProcessing() {
  const [notice, setNotice] = useState<Notice | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [publicMediaConfirmed, setPublicMediaConfirmed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    void apiRequest<Notice>('/api/v1/privacy/notice', { signal: controller.signal }).then(setNotice, () => undefined);
    return () => controller.abort();
  }, []);
  const version = confirmed && notice?.cloudEnabled ? notice.version : undefined;
  const publicMediaVersion = publicMediaConfirmed ? notice?.geminiFreeMediaNotice ?? undefined : undefined;
  const isBlocked = (purpose: CloudPurpose) => notice?.providers[purpose] === 'Google Gemini' && !notice.geminiPaidProjectConfirmed;
  return { notice, confirmed, setConfirmed, version, isBlocked, publicMediaConfirmed, setPublicMediaConfirmed, publicMediaVersion };
}

export function CloudProcessingNotice({ cloud, uses, disabled }: {
  cloud: ReturnType<typeof useCloudProcessing>;
  uses: CloudPurpose[];
  disabled?: boolean;
}) {
  const active = uses.flatMap(key => {
    const provider = cloud.notice?.providers[key];
    return provider ? [{ key, provider, blocked: cloud.isBlocked(key) }] : [];
  });
  if (!active.length) return null;
  const available = active.filter(item => !item.blocked);
  const publicMedia = cloud.notice?.geminiFreeMediaNotice && active.some(item => item.blocked && item.key === 'scan');
  return (
    <div className="space-y-2 rounded-lg border border-border p-3 text-xs text-muted-foreground">
      {publicMedia ? <>
        <p>Use public or fictional bills free of personal, confidential, or sensitive information.</p>
        <label className="flex items-start gap-2 text-foreground">
          <input type="checkbox" checked={cloud.publicMediaConfirmed} disabled={disabled}
            onChange={event => cloud.setPublicMediaConfirmed(event.target.checked)} />
          My next upload meets these requirements.
        </label>
      </> : active.some(item => item.blocked) && <p>Private invoice data requires a verified paid Gemini project. You can enter the details manually.</p>}
      {cloud.notice?.cloudEnabled && available.length ? <>
        <p>Optional cloud processing</p>
        {available.map(({ key, provider }) => <p key={key}>{provider}. {purposes[key]}</p>)}
        <p>The provider’s own data terms apply. Use only data you are authorised to share.</p>
        <label className="flex items-start gap-2 text-foreground">
          <input type="checkbox" checked={cloud.confirmed} disabled={disabled}
            onChange={event => cloud.setConfirmed(event.target.checked)} />
          Allow cloud processing in this workspace. Clear this checkbox to stop future transfers.
        </label>
      </> : !cloud.notice?.cloudEnabled && !publicMedia && <p>Cloud processing is disabled for this business. You can enter details manually.</p>}
      {cloud.notice?.contactEmail && <p>Privacy requests and grievances may be sent to <a className="underline" href={`mailto:${cloud.notice.contactEmail}`}>{cloud.notice.contactEmail}</a>.</p>}
    </div>
  );
}
