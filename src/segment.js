// Permissive Bangla segmentation.
//
// Per the resolved open questions, pairing is FULLY MANUAL and the user forms
// units "their own way, how the glyph matches" — so segmentation must not impose
// a rigid rule. We provide grapheme-cluster segmentation as a sensible DEFAULT
// (keeps প্র, কি, etc. together the way the eye reads them) and expose the raw
// codepoints so the panel can let the user split/merge units freely.

const clusterSeg = new Intl.Segmenter('bn', { granularity: 'grapheme' });

// Default units: extended grapheme clusters (base + trailing matras/joined
// conjuncts stay together). Returns array of strings.
export function segmentUnits(word) {
  if (!word) return [];
  return [...clusterSeg.segment(word)].map((s) => s.segment).filter((u) => u.trim() !== '');
}

// Raw codepoints, for a panel "split this unit" affordance.
export function codepoints(word) {
  return [...(word || '')];
}

// Direction-independent pair key: sort the two units, join with "|".
// (Matches keyOf in the handoff; kept here so segmentation + keying live together.)
export function keyOf(a, b) {
  return [a, b].sort().join('|');
}

// Given a word, enumerate every UNORDERED pair of its units (deduped by key).
// This is what /suggest walks to decide which pairs the library already has —
// no correspondence is guessed; every possible pairing is offered.
export function enumeratePairs(word) {
  const units = segmentUnits(word);
  const seen = new Set();
  const pairs = [];
  for (let i = 0; i < units.length; i++) {
    for (let j = i + 1; j < units.length; j++) {
      const key = keyOf(units[i], units[j]);
      if (seen.has(key)) continue;
      seen.add(key);
      pairs.push({ key, a: units[i], b: units[j] });
    }
  }
  return { units, pairs };
}
