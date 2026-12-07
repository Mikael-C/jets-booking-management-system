/**
 * Website request form (build pack F13, review D-1a). Public, no login.
 *   GET  /api/public/request/config        deposit amount and whether card payment is set up
 *   POST /api/public/request               route, dates, passengers per leg, contact → REQ-… with source "Website";
 *                                          when card payment is set up, a Stripe checkout for the booking deposit
 *   POST /api/public/request/:ref/check    after the card checkout: records the deposit when Stripe says it is paid
 * The request lists on Direct clients with its source; the desk quotes it like any request. A paid deposit
 * prints as "Less booking deposit paid" on the agreement and the first invoice.
 */
const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const axios = require('axios');
const AgentRequest = require('../models/AgentRequest');

const clean = (v, max = 200) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, max);
const CURRENCIES = ['EUR', 'USD', 'GBP', 'CHF'];

// A small in-memory guard against form spam (per address, 5 requests an hour)
const hits = new Map();
function tooMany(ip) {
  const now = Date.now();
  const list = (hits.get(ip) || []).filter((t) => now - t < 60 * 60 * 1000);
  list.push(now);
  hits.set(ip, list);
  if (hits.size > 5000) hits.clear();
  return list.length > 5;
}

async function depositConfig() {
  let amount = 500;
  let terms = 'credited against the charter price; refunded if no aircraft is found.';
  try {
    const CuratorTierConfig = require('../models/CuratorTierConfig');
    const c = await CuratorTierConfig.findOne({ singletonKey: 'default_config' }).lean();
    if (c && c.directRoute) {
      if (Number(c.directRoute.bookingDeposit) >= 0) amount = Number(c.directRoute.bookingDeposit);
      if (c.directRoute.depositTerms) terms = String(c.directRoute.depositTerms);
    }
  } catch {
    /* defaults */
  }
  return { amount, currency: 'EUR', terms, card: Boolean(process.env.STRIPE_SECRET_KEY) };
}

const frontendBase = (req) => {
  const fromBody = req.body && typeof req.body.origin === 'string' && /^https?:\/\/[^\s/]+$/i.test(req.body.origin) ? req.body.origin : '';
  const fromEnv = String(process.env.FRONTEND_URL || '').split(',')[0].trim().replace(/\/+$/, '');
  return fromBody || fromEnv || 'http://localhost:3000';
};

router.get('/config', async (req, res) => {
  const d = await depositConfig();
  res.json({ success: true, data: { deposit: { amount: d.amount, currency: d.currency, terms: d.terms }, card: d.card } });
});

router.post('/', async (req, res) => {
  const b = req.body || {};
  // Hidden field a person never fills in
  if (clean(b.website, 50)) return res.status(201).json({ success: true, data: { requestNumber: '' } });
  const ip = String(req.headers['x-forwarded-for'] || req.ip || '').split(',')[0].trim();
  if (tooMany(ip)) return res.status(429).json({ success: false, message: 'Too many requests from this address. Please call or email us instead.' });

  const name = clean(b.name, 160);
  const email = clean(b.email, 160).toLowerCase();
  const phone = clean(b.phone, 60);
  if (name.length < 2) return res.status(400).json({ success: false, message: 'Please add your name.' });
  if (!/^\S+@\S+\.\S+$/.test(email)) return res.status(400).json({ success: false, message: 'Please add a valid email address.' });
  const today = new Date().toISOString().slice(0, 10);
  const legs = (Array.isArray(b.legs) ? b.legs : [])
    .slice(0, 8)
    .map((l) => ({
      originIcao: clean(l.from, 4).toUpperCase(),
      destIcao: clean(l.to, 4).toUpperCase(),
      flightDate: clean(l.date, 10),
      departureTime: clean(l.time, 5),
      paxCount: Math.max(0, Math.min(99, Math.floor(Number(l.pax) || 0)))
    }));
  if (!legs.length) return res.status(400).json({ success: false, message: 'Add at least one flight.' });
  for (let i = 0; i < legs.length; i++) {
    const l = legs[i];
    if (!/^[A-Z0-9]{3,4}$/.test(l.originIcao) || !/^[A-Z0-9]{3,4}$/.test(l.destIcao)) return res.status(400).json({ success: false, message: `Flight ${i + 1}: choose both airports.` });
    if (l.originIcao === l.destIcao) return res.status(400).json({ success: false, message: `Flight ${i + 1}: departure and destination are the same.` });
    if (!/^\d{4}-\d{2}-\d{2}$/.test(l.flightDate) || l.flightDate < today) return res.status(400).json({ success: false, message: `Flight ${i + 1}: choose a date from today on.` });
    if (i > 0 && l.flightDate < legs[i - 1].flightDate) return res.status(400).json({ success: false, message: `Flight ${i + 1} is dated before flight ${i}.` });
    if (!(l.paxCount > 0)) return res.status(400).json({ success: false, message: `Flight ${i + 1}: add the number of passengers.` });
  }

  const dep = await depositConfig();
  const { getNextFeSequence } = require('../services/bookingIdentifiers');
  const token = await getNextFeSequence();
  const requestNumber = `REQ-${token}`;
  const route = [legs[0].originIcao, ...legs.map((l) => l.destIcao)].join(' → ');
  const round = legs.length === 2 && legs[1].originIcao === legs[0].destIcao && legs[1].destIcao === legs[0].originIcao;
  const key = crypto.randomBytes(12).toString('hex');
  const withDeposit = dep.card && dep.amount > 0;

  let r;
  try {
    r = await AgentRequest.create({
      id: requestNumber,
      requestNumber,
      tripId: `TRI-${token}`,
      quoteGroupId: `QUO-${token}`,
      type: 'quote',
      title: `Website request: ${route} (${clean(b.company, 160) || name})`,
      agentName: '',
      agentEmail: '',
      status: 'pending',
      source: 'Website',
      channel: 'website',
      publicKey: key,
      clientName: name,
      clientEmail: email,
      clientPhone: phone,
      companyName: clean(b.company, 160),
      route,
      tripType: legs.length === 1 ? 'one_way' : round ? 'round_trip' : 'multi_leg',
      originIcao: legs[0].originIcao,
      destIcao: legs[0].destIcao,
      flightDate: legs[0].flightDate,
      departureTime: legs[0].departureTime,
      returnFlightDate: round ? legs[1].flightDate : '',
      multiLegs: legs,
      additionalLegs: legs.slice(1),
      paxCount: Math.max(...legs.map((l) => l.paxCount)),
      categoryLabel: clean(b.category, 60),
      deskNote: clean(b.notes, 2000),
      agentMarginPct: 0,
      optionsWanted: 1,
      // The deposit waits for the card payment; it counts only once Stripe confirms it
      deposit: withDeposit ? { amount: dep.amount, currency: dep.currency, method: 'card', status: 'awaiting_payment', paidAt: null } : null,
      depositAmount: 0,
      tokensUsed: 0
    });
  } catch {
    return res.status(500).json({ success: false, message: 'The request could not be sent. Please try again or contact us.' });
  }

  // The desk sees it at once (bell), with the source
  try {
    const { notifyDesk } = require('../services/curatorThread');
    await notifyDesk({
      event: 'new_request',
      entityId: requestNumber,
      title: `New website request ${requestNumber} from ${name}`,
      message: `${legs.map((l) => `${l.originIcao} → ${l.destIcao} ${l.flightDate} · ${l.paxCount} pax`).join(', ')}${withDeposit ? ' · deposit awaiting card payment' : ''}`,
      link: `/direct/${encodeURIComponent(requestNumber)}`,
      email: true
    });
  } catch {
    /* best effort */
  }

  let checkoutUrl = '';
  if (withDeposit) {
    try {
      const base = frontendBase(req);
      const params = new URLSearchParams();
      params.append('mode', 'payment');
      params.append('success_url', `${base}/request?ref=${encodeURIComponent(requestNumber)}&k=${key}&paid=1`);
      params.append('cancel_url', `${base}/request?ref=${encodeURIComponent(requestNumber)}&k=${key}&paid=0`);
      params.append('customer_email', email);
      params.append('line_items[0][quantity]', '1');
      params.append('line_items[0][price_data][currency]', dep.currency.toLowerCase());
      params.append('line_items[0][price_data][unit_amount]', String(Math.round(dep.amount * 100)));
      params.append('line_items[0][price_data][product_data][name]', `Booking deposit · ${requestNumber}`);
      params.append('metadata[requestNumber]', requestNumber);
      const s = await axios.post('https://api.stripe.com/v1/checkout/sessions', params.toString(), {
        headers: { Authorization: `Bearer ${process.env.STRIPE_SECRET_KEY}`, 'Content-Type': 'application/x-www-form-urlencoded' },
        timeout: 15000
      });
      checkoutUrl = s.data.url;
      await AgentRequest.updateOne({ _id: r._id }, { $set: { 'deposit.checkoutId': s.data.id } });
    } catch {
      // The request is saved; the desk takes the deposit another way
      checkoutUrl = '';
      await AgentRequest.updateOne({ _id: r._id }, { $set: { deposit: null } }).catch(() => {});
    }
  }

  res.status(201).json({
    success: true,
    data: { requestNumber, key, checkoutUrl, deposit: checkoutUrl ? { amount: dep.amount, currency: dep.currency, terms: dep.terms } : null }
  });
});

router.post('/:ref/check', async (req, res) => {
  const k = clean((req.body && req.body.k) || req.query.k, 64);
  if (!k || k.length < 16) return res.status(404).json({ success: false, message: 'Request not found.' });
  const r = await AgentRequest.findOne({ requestNumber: clean(req.params.ref, 40), publicKey: k });
  if (!r) return res.status(404).json({ success: false, message: 'Request not found.' });
  const dep = r.deposit && typeof r.deposit === 'object' ? r.deposit : null;
  const keyStripe = process.env.STRIPE_SECRET_KEY;
  if (dep && dep.checkoutId && dep.status !== 'paid' && keyStripe) {
    try {
      const s = await axios.get(`https://api.stripe.com/v1/checkout/sessions/${dep.checkoutId}`, { headers: { Authorization: `Bearer ${keyStripe}` }, timeout: 15000 });
      if (s.data && s.data.payment_status === 'paid') {
        const amount = Math.round((Number(s.data.amount_total) || 0)) / 100 || Number(dep.amount) || 0;
        r.set('deposit', { ...dep, amount, status: 'paid', paidAt: new Date(), method: 'card', provider: 'Stripe', reference: dep.checkoutId, recordedBy: 'Website · card' });
        r.set('depositAmount', amount);
        r.markModified('deposit');
        await r.save();
        try {
          const { notifyDesk } = require('../services/curatorThread');
          await notifyDesk({
            event: 'deposit_paid',
            entityId: r.requestNumber,
            title: `Deposit paid on ${r.requestNumber}`,
            message: `${r.clientName}: booking deposit paid by card.`,
            link: `/direct/${encodeURIComponent(r.requestNumber)}`
          });
        } catch {
          /* best effort */
        }
      }
    } catch {
      /* Stripe not reachable: the desk can record it by hand */
    }
  }
  const d = r.deposit && typeof r.deposit === 'object' ? r.deposit : null;
  res.json({
    success: true,
    data: {
      requestNumber: r.requestNumber,
      route: r.route,
      deposit: d ? { amount: Number(d.amount) || 0, currency: d.currency || 'EUR', status: d.status || '' } : null
    }
  });
});

module.exports = router;
