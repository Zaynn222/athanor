// Fabrique un document Word (.docx) avec les notes, sans bibliothèque externe.
import { SYMBOLS, COLORS } from './symbols.js';
import { EMBLEMS } from './atalante.js';

const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});
const crc32 = (bytes) => {
  let c = 0xFFFFFFFF;
  for (const b of bytes) c = CRC[(c ^ b) & 255] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
};

// Archive ZIP sans compression : les images JPEG le sont déjà.
function zip(files) {
  const parts = [];
  const directory = [];
  let offset = 0;
  const record = (size, fields) => {
    const view = new DataView(new ArrayBuffer(size));
    for (const [at, value, bytes] of fields) view[bytes === 4 ? 'setUint32' : 'setUint16'](at, value, true);
    return new Uint8Array(view.buffer);
  };
  for (const [name, data] of files) {
    const id = new TextEncoder().encode(name);
    const common = [[0, 0, 2], [8, 0x21 << 16, 4], [10, crc32(data), 4], [14, data.length, 4], [18, data.length, 4], [22, id.length, 2]];
    const local = record(30, [[0, 0x04034B50, 4], [4, 20, 2], [6, 0x0800, 2], [10, 0, 2], [12, 0x21, 2], [14, crc32(data), 4], [18, data.length, 4], [22, data.length, 4], [26, id.length, 2]]);
    const central = record(46, [[0, 0x02014B50, 4], [4, 20, 2], [6, 20, 2], [8, 0x0800, 2], [14, 0x21, 2], [16, common[2][1], 4], [20, data.length, 4], [24, data.length, 4], [28, id.length, 2], [42, offset, 4]]);
    parts.push(local, id, data);
    directory.push(central, id);
    offset += local.length + id.length + data.length;
  }
  const size = directory.reduce((n, p) => n + p.length, 0);
  const end = record(22, [[0, 0x06054B50, 4], [8, files.length, 2], [10, files.length, 2], [12, size, 4], [16, offset, 4]]);
  return new Blob([...parts, ...directory, end], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
}

const clean = (s) => String(s).toWellFormed().replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function paragraph(text, { style, italic, shade, color, center } = {}) {
  const props = `${italic ? '<w:i/>' : ''}${color ? `<w:color w:val="${color}"/>` : ''}${shade ? `<w:shd w:val="clear" w:color="auto" w:fill="${shade}"/>` : ''}`;
  const runs = String(text).split('\n').map((line, i) => `${i ? '<w:br/>' : ''}<w:t xml:space="preserve">${clean(line)}</w:t>`).join('');
  const layout = `${style ? `<w:pStyle w:val="${style}"/>` : ''}${center ? '<w:jc w:val="center"/>' : ''}`;
  return `<w:p>${layout ? `<w:pPr>${layout}</w:pPr>` : ''}<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ''}${runs}</w:r></w:p>`;
}

const ornament = () => paragraph('━━━━━━━━  ❦  ━━━━━━━━', { color: 'B89A5E', center: true });

function picture(n, width, height, maxWidth = 5_400_000, center = false) {
  const scale = Math.min(maxWidth / width, 7_000_000 / height);
  const [cx, cy] = [Math.round(width * scale), Math.round(height * scale)];
  return `<w:p>${center ? '<w:pPr><w:jc w:val="center"/></w:pPr>' : ''}<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${n}" name="Gravure ${n}"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${n}" name="image${n}.jpg"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="img${n}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
}

const style = (id, name, size, color, extra = '') => `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="120"/>${extra}</w:pPr><w:rPr><w:b/><w:color w:val="${color}"/><w:sz w:val="${size}"/></w:rPr></w:style>`;

export const hasNotes = (b) => Boolean(b.bookmarks?.length || b.highlights?.length || b.gravures?.length || b.notebook?.text?.trim());

export const hasShared = (s) => Boolean(s && (s.notebook.text.trim() || s.terms.length || s.links.length));

function sharedSection(shared) {
  if (!hasShared(shared)) return '';
  let body = paragraph('Entre mes livres', { style: 'Heading1' });
  if (shared.notebook.text.trim()) body += paragraph('Carnet général', { style: 'Heading2' }) + paragraph(shared.notebook.text);
  if (shared.terms.length) {
    body += paragraph('Glossaire', { style: 'Heading2' });
    for (const t of [...shared.terms].sort((a, b) => a.term.localeCompare(b.term, 'fr'))) {
      body += paragraph(t.term, { style: 'Heading3' }) + (t.definition ? paragraph(t.definition) : '');
    }
  }
  if (shared.links.length) {
    body += paragraph('Liens entre passages', { style: 'Heading2' });
    const end = (e) => `${e.name}, page ${e.page}${e.label ? ` (« ${e.label} »)` : ''}`;
    for (const l of shared.links) body += paragraph(`${end(l.a)}  ⇄  ${end(l.b)}${l.note ? `\n${l.note}` : ''}`);
  }
  return body;
}

// getImage(livre, gravure) rend l'image JPEG, ou null si elle est introuvable.
export async function buildDocument(books, getImage, shared) {
  const media = [];
  async function add(image, maxWidth, center) {
    const bitmap = await createImageBitmap(image);
    media.push(new Uint8Array(await image.arrayBuffer()));
    const xml = picture(media.length, bitmap.width, bitmap.height, maxWidth, center);
    bitmap.close();
    return xml;
  }

  // Une gravure d'Atalante, convertie en JPEG (Word ne lit pas le format d'origine), avec sa devise.
  async function emblem(n, maxWidth) {
    try {
      const bitmap = await createImageBitmap(await (await fetch(`img/emblemes/${n}.webp`)).blob());
      const canvas = document.createElement('canvas');
      [canvas.width, canvas.height] = [bitmap.width, bitmap.height];
      canvas.getContext('2d').drawImage(bitmap, 0, 0);
      bitmap.close();
      const jpeg = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
      return await add(jpeg, maxWidth, true) + paragraph(`« ${EMBLEMS[n - 1].french} »`, { italic: true, color: '4D5876', center: true });
    } catch (error) {
      console.warn('Gravure indisponible', error);
      return '';
    }
  }

  // Page de titre.
  let body = paragraph('ATHANOR', { style: 'Title', center: true })
    + paragraph('Lis, relis, travaille, et tu trouveras', { italic: true, color: '8E1B22', center: true })
    + ornament()
    + await emblem(42, 3_600_000)
    + paragraph('Mes notes', { style: 'Heading2', center: true })
    + paragraph(`Exporté le ${new Date().toLocaleDateString('fr-FR', { dateStyle: 'long' })}`, { italic: true, center: true })
    + '<w:p><w:r><w:br w:type="page"/></w:r></w:p>'
    + sharedSection(shared);

  for (const book of books.filter(hasNotes)) {
    body += ornament() + paragraph(book.name, { style: 'Heading1', center: true });
    if (book.emblem) body += await emblem(book.emblem, 2_200_000);
    if (book.notebook?.text?.trim()) body += paragraph('Carnet', { style: 'Heading2' }) + paragraph(book.notebook.text);
    const items = [
      ...(book.bookmarks || []).map((m) => ({ page: m.page, y: 0, mark: m })),
      ...(book.highlights || []).map((h) => ({ page: h.page, y: h.rects[0][1], h })),
      ...(book.gravures || []).map((g) => ({ page: g.page, y: g.rect[1], g })),
    ].sort((a, b) => a.page - b.page || a.y - b.y);
    let current = 0;
    for (const { page, mark, h, g } of items) {
      if (page !== current) { current = page; body += paragraph(`Page ${page}`, { style: 'Heading2' }); }
      if (mark) body += paragraph(`Ruban « ${SYMBOLS[mark.symbol].label} »${mark.name ? ` : ${mark.name}` : ''}`, { color: '8E1B22' });
      if (h) {
        body += paragraph(h.text ? `« ${h.text} »` : '(zone encadrée)', { shade: COLORS[h.color].value.slice(1) });
        if (h.note) body += paragraph(h.note);
        if (h.tags.length) body += paragraph(h.tags.map((t) => `# ${t}`).join('  '), { italic: true, color: '4D5876' });
      }
      if (g) {
        body += paragraph(g.title || 'Gravure', { style: 'Heading3' });
        const image = await getImage(book, g);
        if (image) body += await add(image);
        else body += paragraph('(image introuvable)', { italic: true });
        if (g.note) body += paragraph(g.note);
      }
    }
  }

  const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const w = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
  const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const text = (s) => new TextEncoder().encode(head + s);
  return zip([
    ['[Content_Types].xml', text('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="jpg" ContentType="image/jpeg"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>')],
    ['_rels/.rels', text(`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="word/document.xml"/></Relationships>`)],
    ['word/_rels/document.xml.rels', text(`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="styles" Type="${rel}/styles" Target="styles.xml"/>${media.map((_, i) => `<Relationship Id="img${i + 1}" Type="${rel}/image" Target="media/image${i + 1}.jpg"/>`).join('')}</Relationships>`)],
    ['word/styles.xml', text(`<w:styles ${w}><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:pPr><w:spacing w:after="120"/></w:pPr><w:rPr><w:rFonts w:ascii="Garamond" w:hAnsi="Garamond"/><w:sz w:val="22"/><w:lang w:val="fr-FR"/></w:rPr></w:style>${style('Title', 'Title', 44, '14203F')}${style('Heading1', 'heading 1', 34, '8E1B22', '<w:outlineLvl w:val="0"/>')}${style('Heading2', 'heading 2', 26, '14203F', '<w:outlineLvl w:val="1"/>')}${style('Heading3', 'heading 3', 22, '4D5876', '<w:outlineLvl w:val="2"/>')}</w:styles>`)],
    ['word/document.xml', text(`<w:document ${w} xmlns:r="${rel}" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134"/></w:sectPr></w:body></w:document>`)],
    ...media.map((data, i) => [`word/media/image${i + 1}.jpg`, data]),
  ]);
}
