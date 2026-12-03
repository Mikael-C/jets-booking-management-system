/**
 * Passengers per leg · reminders (client change 8, build pack §8): when a leg still has missing passenger
 * details, the account manager and the Curator get a bell reminder at 72 h and again at 24 h before departure.
 * Runs hourly while the server is up; each reminder is sent once per trip, leg and threshold.
 */
const Booking = require('../models/Booking');
const Contact = require('../models/Contact');
const LP = require('./legPassengers');
const MF = require('./manifestService');
const { notify, deskFor, dutyDesk, curatorUser } = require('./notificationService');
const logger = require('../middleware/logger');

const THRESHOLDS = [72, 24];
const day = (d) => d.toISOString().slice(0, 10);

async function runPassengerReminders(now = Date.now()) {
  const from = day(new Date(now - 86400000));
  const to = day(new Date(now + 4 * 86400000));
  const docs = await Booking.find({
    isDeleted: { $ne: true },
    isBooked: true,
    isCancelled: { $ne: true },
    legs: { $elemMatch: { flightDate: { $gte: from, $lte: to } } }
  })
    .select('tripId tripNumber quoteVersion legs agentEmail paxReminders manifestSends legOperators operatorId')
    .lean();
  // Only the live (highest) booked version of each trip
  const latest = new Map();
  docs.forEach((b) => {
    const k = String(b.tripId || b._id);
    const cur = latest.get(k);
    if (!cur || (Number(b.quoteVersion) || 1) > (Number(cur.quoteVersion) || 1)) latest.set(k, b);
  });
  let sent = 0;
  for (const b of latest.values()) {
    const ids = [...new Set((b.legs || []).flatMap((l) => (l.passengers || []).map((p) => String(p.contactId || ''))).filter(Boolean))];
    const contacts = ids.length
      ? await Contact.find({ $or: [{ id: { $in: ids } }, { _id: { $in: ids.filter((x) => /^[a-f0-9]{24}$/i.test(x)) } }] })
          .select('id fullName dateOfBirth nationality passportDetails idDetails')
          .lean()
          .catch(() => [])
      : [];
    const v = LP.view(b, contacts);
    const done = new Set(Array.isArray(b.paxReminders) ? b.paxReminders : []);
    const add = [];
    for (let li = 0; li < v.legs.length; li++) {
      const x = LP.legInfo(v, li, now);
      if (x.sev === 'flown' || !x.issues.length || x.hoursToGo === null) continue;
      const due = THRESHOLDS.filter((h) => x.hoursToGo <= h);
      if (!due.length) continue;
      const h = Math.min(...due);
      const key = `leg${li + 1}:${h}`;
      if (done.has(key)) continue;
      const trip = String(b.tripId || '').replace(/^TRI-/i, '');
      const leg = v.legs[li];
      const title = `Passengers · TRI-${trip} leg ${li + 1} departs in ${Math.max(1, Math.round(x.hoursToGo))} h`;
      const text = `Leg ${li + 1} · ${leg.from} → ${leg.to}: ${x.issues.join(' · ')}. The flight brief and manifest wait until the leg is complete.`;
      const desk = b.agentEmail ? await deskFor(b.agentEmail) : await dutyDesk();
      const people = [...(desk || [])];
      if (b.agentEmail) {
        const c = await curatorUser(b.agentEmail);
        if (c) people.push(c);
      }
      await notify(people, { event: 'passengers_missing', ref: `TRI-${trip}`, title, text, link: `/trips/${trip}/passengers`, priority: h === 24 ? 'high' : 'medium', email: h === 24 });
      add.push(key);
      sent += 1;
    }
    // Manifest task: not sent (or changed since sending) within 48 h of a leg → the desk gets a task once per leg
    const mf = MF.stateOf(b, contacts, now);
    if (mf.state !== 'sent') {
      for (const leg of mf.legs) {
        if (leg.hoursToGo === null || leg.hoursToGo < 0 || leg.hoursToGo > 48) continue;
        const key = `manifest:leg${leg.leg}`;
        if (done.has(key)) continue;
        const trip = String(b.tripId || '').replace(/^TRI-/i, '');
        const desk = b.agentEmail ? await deskFor(b.agentEmail) : await dutyDesk();
        await notify(desk || [], {
          event: 'manifest_due',
          ref: `TRI-${trip}`,
          title: `Manifest · TRI-${trip} leg ${leg.leg} departs in ${Math.max(1, Math.round(leg.hoursToGo))} h`,
          text:
            mf.state === 'waiting'
              ? `The manifest cannot be sent yet: ${mf.legs.flatMap((x) => x.issues.map((i) => `leg ${x.leg} ${i}`)).join(' · ')}.`
              : mf.state === 'changed'
                ? `The passengers changed after ${mf.last && mf.last.number} was sent. Resend ${mf.number} to the operator.`
                : `${mf.number} is ready and has not been sent to the operator.`,
          link: `/trips/${trip}/documents`,
          priority: 'high',
          email: true
        });
        add.push(key);
        sent += 1;
        break;
      }
    }
    if (add.length) await Booking.updateOne({ _id: b._id }, { $addToSet: { paxReminders: { $each: add } } }).catch(() => {});
  }
  return sent;
}

function startPassengerReminders() {
  const run = () =>
    runPassengerReminders()
      .then((n) => n && logger.info(`Passenger reminders sent: ${n}`))
      .catch((e) => logger.warn(`Passenger reminders skipped: ${e.message}`));
  setTimeout(run, 60 * 1000);
  return setInterval(run, 60 * 60 * 1000);
}

module.exports = { runPassengerReminders, startPassengerReminders };
