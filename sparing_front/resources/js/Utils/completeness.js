// "Kelengkapan data hari ini" as one bar over the whole day:
//   received  arrived at the server
//   missing   a later reading arrived, these did not: really lost
//   marked    sent as calibration, stopped or broken instead of a reading
//   late      the site has sent nothing for longer than its hourly round
//   waiting   read since the last arrival, sent with the next hourly round
//   notYet    the part of the day still to come
// The headline percentage (received ÷ due) says how complete the data is so
// far; the bar shows how far through the day that is, so 96% at 17:00 no
// longer reads as "the day is 96% done".

const round1 = (value) => Math.round(value * 10) / 10;

export function completenessSegments(kpi) {
  if (!kpi || !Number.isFinite(kpi.actual) || !Number.isFinite(kpi.expected)) return null;
  const received = Math.max(0, kpi.actual);
  const due = Math.max(0, kpi.expected);
  // Older API versions sent no whole-day target: the bar then ends at "due".
  const total = Math.max(Number.isFinite(kpi.expected_total) ? kpi.expected_total : due, received, due);
  const count = (value) => (Number.isFinite(value) ? Math.max(0, value) : 0);
  const late = count(kpi.late);
  const waiting = count(kpi.waiting);
  const marked = count(kpi.marked);
  // Older API versions did not tell these apart: all that is due and absent is missing.
  const missing = Number.isFinite(kpi.missing) ? count(kpi.missing) : Math.max(0, due - received);
  const notYet = Math.max(0, total - Math.max(due, received) - waiting);
  const pct = (part) => (total > 0 ? round1((part / total) * 100) : 0);
  const widths = {
    receivedPct: pct(received), missingPct: pct(missing), markedPct: pct(marked), latePct: pct(late), waitingPct: pct(waiting),
  };
  const used = Object.values(widths).reduce((sum, width) => sum + width, 0);
  return {
    received,
    missing,
    marked,
    late,
    waiting,
    notYet,
    total,
    ...widths,
    // The remainder, so the widths always add up to exactly 100%.
    notYetPct: notYet > 0 ? round1(100 - used) : 0,
  };
}
