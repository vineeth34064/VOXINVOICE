import { apiRequest, ApiClientError } from '../api/client';

export interface IssuanceResponse {
  voucher?: { verificationStatus: string; voucherNumber?: string };
  pdf?: { fileName: string } | null;
  pdfWarning?: string;
}

export async function issueReviewedInvoice(draft: { id: string; version: number; contentHash: string }) {
  try {
    const result = await apiRequest<IssuanceResponse>(`/api/v1/invoices/drafts/${draft.id}/issue`, {
      method: 'POST', body: JSON.stringify({ version: draft.version, contentHash: draft.contentHash }),
    });
    if (result.voucher?.verificationStatus === 'VERIFIED' && result.pdf) {
      return { message: `Invoice ${result.voucher.voucherNumber ?? ''} is ready to download.` };
    }
    return { message: result.pdfWarning ?? 'TallyPrime confirmation is pending. Check the invoice in All Invoices.', error: true };
  } catch (error) {
    return { message: error instanceof ApiClientError ? error.payload.userMessage : 'The draft is saved. Check its TallyPrime status in All Invoices.', error: true };
  }
}
