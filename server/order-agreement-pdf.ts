import { readFile } from 'node:fs/promises';
import PDFDocument from 'pdfkit';
import { purchasedAgreementFields } from './order-delivery.ts';
import type { AccessAgreement, AccessOrder } from './repository.ts';

export async function renderPurchasedAgreementPdf(order: AccessOrder, agreement: AccessAgreement) {
  const font = await readFile(new URL('../assets/fonts/space-grotesk-logo-source.ttf', import.meta.url));
  const options = {
    size: 'LETTER',
    margin: 54,
    font: '', // Skip PDFKit's default font so the PDF only uses the embedded face.
    info: {
      Title: agreement.license + ' · ' + agreement.title,
      Author: 'Joel Tracks',
      CreationDate: new Date(agreement.acceptedAt)
    }
  };

  return new Promise<Uint8Array<ArrayBuffer>>((resolve, reject) => {
    const doc = new PDFDocument(options);
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.once('error', reject);
    doc.once('end', () => resolve(Buffer.concat(chunks)));

    doc.font(font).fillColor('#23625d').fontSize(10).text('JOEL TRACKS', { characterSpacing: 1.5 });
    doc.moveDown(0.55).fillColor('#131b1c').fontSize(29).text(agreement.license);
    doc.moveDown(0.25).fontSize(16).text(agreement.title);
    doc.moveDown(0.85);

    doc.fontSize(10);
    for (const [label, value] of purchasedAgreementFields(order, agreement)) {
      doc.fillColor('#354447').text(label + '  ', { continued: true });
      doc.fillColor('#131b1c').text(value, { lineGap: 3 });
    }

    doc.moveDown(0.85).fontSize(15).text('Accepted license terms');
    doc.moveDown(0.35).fontSize(10.5).text(agreement.text, { lineGap: 2 });
    doc.end();
  });
}
