/**
 * Secure document link, public (no login): the link carries a long random token made by the Curator in the
 * OrbAero app's share sheet. It shows one stored PDF (signed agreement, signature certificate, signed copy),
 * stops working 7 days after the trip's last flight, and the Curator can revoke it.
 *   GET /api/public/doc/:token
 */
const express = require('express');
const router = express.Router();
const DocumentLink = require('../models/DocumentLink');
const Booking = require('../models/Booking');

const page = (title, text) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>` +
  `<style>body{margin:0;font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;background:#F4F1EA;color:#1E2D44;display:flex;min-height:100vh;align-items:center;justify-content:center}` +
  `main{max-width:420px;padding:32px;text-align:center}h1{font-size:20px;margin:0 0 8px}p{color:#5B6578;line-height:1.5}b{color:#B8935A;letter-spacing:.2em;font-size:12px}</style></head>` +
  `<body><main><b>ORBAERO</b><h1>${title}</h1><p>${text}</p></main></body></html>`;

router.get('/:token', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.set('X-Robots-Tag', 'noindex');
  const t = String(req.params.token || '');
  if (t.length < 20 || t.length > 80 || !/^[A-Za-z0-9_-]+$/.test(t)) return res.status(404).type('html').send(page('Link not valid', 'Check the link, or ask your Curator for a new one.'));
  const link = await DocumentLink.findOne({ token: t });
  if (!link) return res.status(404).type('html').send(page('Link not valid', 'Check the link, or ask your Curator for a new one.'));
  if (link.revokedAt) return res.status(410).type('html').send(page('This link was withdrawn', 'Ask your Curator for the current document.'));
  if (link.expiresAt && link.expiresAt.getTime() < Date.now()) return res.status(410).type('html').send(page('This link has ended', 'Document links end 7 days after the last flight. Ask your Curator if you need a copy.'));
  const b = await Booking.findById(link.bookingId).select('signedDocuments wetSignature tripId isDeleted').lean();
  if (!b || b.isDeleted) return res.status(404).type('html').send(page('Document not found', 'Ask your Curator for the current document.'));
  let dataUrl = '';
  let fileName = 'document.pdf';
  if (link.file === 'signed_upload') {
    const w = b.wetSignature || {};
    dataUrl = w.file || '';
    fileName = w.fileName || 'signed-agreement.pdf';
  } else {
    const f = (b.signedDocuments || []).find((x) => x && x.kind === link.file);
    dataUrl = (f && f.dataUrl) || '';
    fileName = (f && f.fileName) || `${link.ref || 'document'}.pdf`;
  }
  const m = String(dataUrl).match(/^data:([^;]+);base64,(.*)$/s);
  if (!m) return res.status(404).type('html').send(page('Document not ready', 'Ask your Curator for the current document.'));
  const buf = Buffer.from(m[2], 'base64');
  DocumentLink.updateOne({ _id: link._id }, { $inc: { views: 1 }, $set: { lastViewedAt: new Date() } }).catch(() => {});
  res.set({
    'Content-Type': m[1],
    'Content-Length': buf.length,
    'Content-Disposition': `inline; filename="${String(fileName).replace(/[^\w. -]/g, '')}"`
  });
  res.send(buf);
});

module.exports = router;
