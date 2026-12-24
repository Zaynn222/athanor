import * as pdfjs from '../vendor/pdfjs/pdf.min.mjs';

export const { TextLayer } = pdfjs;
const asset = (path) => new URL(`../vendor/pdfjs/${path}`, import.meta.url).href;
pdfjs.GlobalWorkerOptions.workerSrc = asset('pdf.worker.min.mjs');

// Ne lit que les morceaux demandés : un livre de 300 Mo n'est jamais chargé en entier.
class BlobTransport extends pdfjs.PDFDataRangeTransport {
  constructor(blob, onError) {
    super(blob.size, null);
    this.blob = blob;
    this.onError = onError;
    this.stopped = false;
  }
  requestDataRange(begin, end) {
    this.blob.slice(begin, end).arrayBuffer().then(
      (buffer) => {
        if (this.stopped) return;
        try { this.onDataRange(begin, new Uint8Array(buffer)); }
        catch (error) { console.debug('Morceau devenu inutile', error); } // demande abandonnée entre-temps
      },
      (error) => { if (!this.stopped) this.onError(error); },
    );
  }
  abort() { this.stopped = true; }
}

export function openPdf(blob, { onPassword, onReadError }) {
  const transport = new BlobTransport(blob, onReadError);
  const task = pdfjs.getDocument({
    range: transport,
    rangeChunkSize: 1 << 16,
    disableAutoFetch: true,
    disableStream: true,
    cMapUrl: asset('cmaps/'),
    standardFontDataUrl: asset('standard_fonts/'),
    wasmUrl: asset('wasm/'),
    iccUrl: asset('iccs/'),
  });
  task.onPassword = (update, reason) => {
    const password = onPassword(reason === pdfjs.PasswordResponses.INCORRECT_PASSWORD);
    if (password === null) task.destroy();
    else update(password);
  };
  return task;
}
