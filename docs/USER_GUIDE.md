# VoxInvoice client guide

## Start here

VoxInvoice lets you prepare invoices by speaking, typing, or scanning a bill. After you check the invoice and issue it, VoxInvoice saves it in your company’s TallyPrime and makes a PDF available.

### Try a practice invoice first

If someone gave you a demo link, open it and look for **Sample data**. Choose **Voice Workspace**, select **Text & dictation**, and enter “Generate an invoice for Ramesh Traders for 10 kg Urea.” Choose **Interpret**. Check the customer and item, enter a practice selling price per kilogram, and choose **Save invoice draft**. Open **All Invoices** to find it.

**A draft** is an invoice you can return to and change. **Issue invoice** sends the reviewed invoice to your connected TallyPrime company. Use sample details when practising.

### What your administrator sets up once

1. Your administrator connects your company’s TallyPrime and gives you the **live VoxInvoice HTTPS link** and your own sign-in details.
2. If you are setting up your own business, choose **Create a business account**, enter your business details, and sign in. Ask the person who manages your TallyPrime computer to follow [the setup instructions](../README.md#connect-tallyprime-and-voice-transcription).
3. Open the link in a browser on your phone, laptop, or PC. You can use a different Wi-Fi network or mobile data.
4. On your first visit, allow microphone or camera access if you want to use those features. If your account asks for an authenticator code, open your authenticator app and enter the current code.

The TallyPrime computer must stay on, online, and have your company open when you want to issue invoices. Your administrator sets up the connection on that computer. You can do your daily billing from VoxInvoice.

Ask for the live link if you see **Sample data** or **Read-only phone preview**. A preview is for practice. Use your named account and keep your password and authenticator codes private.

## Create an invoice

### By speaking or typing

1. Choose **New Invoice** to open the **Voice Workspace**.
2. If the customer has a saved mobile number, choose **Dictate mobile number** or enter it and choose **Find customer**. Say the ten digits individually and then choose **Stop dictating mobile number**. Check the digits and choose the correct customer from the results.
3. To bill by name, skip the mobile lookup and include the buyer’s name in the command.
4. Choose the microphone, say the product names, quantities, and units, then stop recording. You can also type your instruction and choose **Interpret**.
5. Check the customer, stock matches, and quantities. Enter or dictate the selling price **per unit** for each line. If a stock match is uncertain, choose the exact item.
6. Review the GST and payable total. Choose **Issue invoice** when you’re ready, or save a draft to complete later.

An example you can try is “Make an invoice for Ramesh Traders, two bags of Urea at ₹300 per bag and one bag of DAP at ₹1,350.” If you already chose the customer by mobile number, you can say the items and quantities on their own and enter the prices in the preview.

### By scanning a bill

1. Go to **Bill Scanner** and select **Open bill camera**. Fit the entire bill into the frame and choose **Capture and scan**. You can also upload a photo or PDF and choose **Scan bill image or PDF**.
2. Compare the buyer, items, quantities, prices, and total shown on screen with the original. A clearly printed bill is easier to read. Correct any unclear handwriting, and use **Look up stock & HSN** to review unmatched items.
3. Compare the total written on the bill with VoxInvoice’s calculated invoice total. Check the review box when the details are correct.
4. Issue the invoice for a verified buyer or save it as a draft. For a new buyer, go to **All Invoices → Complete buyer details** and enter the billing address, state, and GSTIN if registered before issuing.

## Find an invoice or download a PDF

Open **All Invoices** and search by customer or product. Open the matching record and choose **Download PDF** once TallyPrime confirms the invoice. You can open that file to print it. If an issue attempt has an uncertain result, use **Check existing Tally voucher** before trying again. This avoids creating a second voucher.

## Stock and alerts for owners

Open **Products & Inventory** to see available quantities. To create an item, choose **Manage TallyPrime stock items**, select its base unit, and enter an opening quantity if applicable. After saving, select the item and set its **Reorder threshold**. Items below that threshold appear in **Low stock alerts**. Stock quantities are refreshed from TallyPrime after sales.

## If something stops working

| What you see | What to do |
| --- | --- |
| The sign-in page never loads | Check your internet and reopen the HTTPS link from your administrator. If it still fails, send them the time and the message on screen. |
| The microphone or camera is unavailable | Allow it in your browser’s site settings, then try again. You can type the command or upload the bill photo in the meantime. |
| The customer’s mobile number gives no match | Check the digits, search by name, or ask the owner to add the number to the customer record. |
| TallyPrime is disconnected | Save your progress as a draft if that option is available. Ask your administrator to check the TallyPrime computer and company connection. |
| A voucher date is rejected in Educational Mode | Ask your administrator to check the edition and the permitted voucher dates. Use a licensed setup for normal live billing. |
| A voucher saved but the PDF is missing | Open the invoice in **All Invoices** and choose **Generate PDF**. |

Sign out when you finish on a shared device.
