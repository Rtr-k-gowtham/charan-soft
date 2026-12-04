// src/lib/pdfUtils.ts
import html2canvas from 'html2canvas';
import { jsPDF } from 'jspdf';
import { printHtmlElement } from './printUtils';

export { printHtmlElement };

/**
 * Downloads a DOM element as a crisp, production-grade PDF file using html2canvas & jsPDF.
 * Renders at 2x resolution to ensure text, barcode, colors, and tables remain razor-sharp.
 */
export async function downloadElementAsPdf(
  element: HTMLElement,
  filename: string,
  options: {
    pageTitle?: string;
    marginMm?: number;
    quality?: number;
  } = {}
): Promise<void> {
  const marginMm = options.marginMm ?? 10;
  const quality = options.quality ?? 0.95;

  try {
    // Scroll element into view and wait briefly for any font/image paint
    const canvas = await html2canvas(element, {
      scale: 2, // High DPI capture
      useCORS: true,
      allowTaint: true,
      logging: false,
      backgroundColor: '#ffffff',
      windowWidth: element.scrollWidth > 800 ? element.scrollWidth : 1024,
      onclone: (clonedDoc) => {
        // Ensure cloned element is visible and expanded
        const clonedEl = clonedDoc.getElementById(element.id) || clonedDoc.body;
        if (clonedEl) {
          (clonedEl as HTMLElement).style.width = '100%';
          (clonedEl as HTMLElement).style.maxWidth = '210mm';
          (clonedEl as HTMLElement).style.margin = '0 auto';
        }
      },
    });

    const imgData = canvas.toDataURL('image/jpeg', quality);

    // Standard A4 portrait: 210mm x 297mm
    const pdf = new jsPDF({
      orientation: 'portrait',
      unit: 'mm',
      format: 'a4',
      compress: true,
    });

    const pdfPageWidth = 210;
    const pdfPageHeight = 297;
    const contentWidth = pdfPageWidth - marginMm * 2;
    const contentHeight = (canvas.height * contentWidth) / canvas.width;
    const maxPageContentHeight = pdfPageHeight - marginMm * 2;

    let heightLeft = contentHeight;
    let positionY = marginMm;
    let pageNum = 1;

    // First page
    pdf.addImage(imgData, 'JPEG', marginMm, positionY, contentWidth, contentHeight);
    heightLeft -= maxPageContentHeight;

    // Subsequent pages if content overflows A4 height
    while (heightLeft > 2) {
      pdf.addPage();
      pageNum++;
      positionY = marginMm - (pageNum - 1) * maxPageContentHeight;
      pdf.addImage(imgData, 'JPEG', marginMm, positionY, contentWidth, contentHeight);
      heightLeft -= maxPageContentHeight;
    }

    const cleanFilename = filename.toLowerCase().endsWith('.pdf') ? filename : `${filename}.pdf`;
    pdf.save(cleanFilename);
  } catch (error) {
    console.error('Error generating PDF download:', error);
    throw error;
  }
}

/**
 * Renders multiple DOM elements into a single multi-page A4 PDF,
 * starting each element cleanly on a new page.
 */
export async function downloadMultiElementPdf(
  elements: HTMLElement[],
  filename: string,
  options: {
    marginMm?: number;
    quality?: number;
  } = {}
): Promise<void> {
  if (!elements || elements.length === 0) {
    throw new Error('No templates available to export');
  }

  const marginMm = options.marginMm ?? 8;
  const quality = options.quality ?? 0.92;
  const pdf = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  const pdfPageWidth = 210;
  const pdfPageHeight = 297;
  const contentWidth = pdfPageWidth - marginMm * 2;
  const maxPageContentHeight = pdfPageHeight - marginMm * 2;

  for (let i = 0; i < elements.length; i++) {
    const element = elements[i];
    if (i > 0) {
      pdf.addPage();
    }

    const canvas = await html2canvas(element, {
      scale: 2,
      useCORS: true,
      allowTaint: true,
      logging: false,
      backgroundColor: '#ffffff',
      windowWidth: element.scrollWidth > 800 ? element.scrollWidth : 1024,
    });

    const imgData = canvas.toDataURL('image/jpeg', quality);
    const contentHeight = (canvas.height * contentWidth) / canvas.width;

    // Fit cleanly onto one A4 page if slightly taller, otherwise paginate
    if (contentHeight <= maxPageContentHeight * 1.08) {
      const scale = contentHeight > maxPageContentHeight ? maxPageContentHeight / contentHeight : 1;
      const drawW = contentWidth * scale;
      const drawH = contentHeight * scale;
      const offsetX = marginMm + (contentWidth - drawW) / 2;
      pdf.addImage(imgData, 'JPEG', offsetX, marginMm, drawW, drawH);
    } else {
      let heightLeft = contentHeight;
      let pageNum = 1;
      pdf.addImage(imgData, 'JPEG', marginMm, marginMm, contentWidth, contentHeight);
      heightLeft -= maxPageContentHeight;

      while (heightLeft > 2) {
        pdf.addPage();
        pageNum++;
        const positionY = marginMm - (pageNum - 1) * maxPageContentHeight;
        pdf.addImage(imgData, 'JPEG', marginMm, positionY, contentWidth, contentHeight);
        heightLeft -= maxPageContentHeight;
      }
    }
  }

  const cleanFilename = filename.toLowerCase().endsWith('.pdf') ? filename : `${filename}.pdf`;
  pdf.save(cleanFilename);
}
