export function BrandWordmark({ iconOnly = false }: { iconOnly?: boolean }) {
  return (
    <span className="vox-wordmark" aria-label={iconOnly ? 'VoxInvoice' : undefined}>
      <span className="vox-brand-mark" aria-hidden="true"><i /><i /><i /><i /><i /></span>
      {!iconOnly && <span>VoxInvoice</span>}
    </span>
  );
}
