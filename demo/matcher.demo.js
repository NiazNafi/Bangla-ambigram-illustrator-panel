// Runnable demo: prints a REAL fit_score for a পঅ pair and sanity cases.
//   node test/matcher.demo.js
import { matchGlyphs } from '../src/match.js';
import { glyphP, glyphA, glyphY, TRANSFORM_180 } from './glyphs.js';

const pct = (n) => (n * 100).toFixed(1) + '%';
function show(title, r) {
  console.log(`\n${title}`);
  console.log(`  fit_score = ${r.fit_score}   (avg_cost=${r.avg_cost}, coverage=${pct(r.coverage)})`);
  console.log('  stroke_map:');
  for (const m of r.stroke_map) console.log(`    ${m.from}  ->  ${m.to}   cost=${m.cost.toFixed(4)}`);
  if (r.unmatched_source.length) console.log(`  unmatched_source: ${r.unmatched_source.join(', ')}`);
  if (r.unmatched_target.length) console.log(`  unmatched_target: ${r.unmatched_target.join(', ')}`);
}

console.log('=== Ambigram stroke matcher demo (synthetic glyphs) ===');

// 1) Ground truth: অ IS প rotated 180° → expect fit ≈ 1.0, clean stroke map.
show('[1] প  →(180°)→  অ   (ground-truth correct pair)',
  matchGlyphs(glyphP, glyphA, { transform: TRANSFORM_180 }));

// 2) Wrong pair: প@180° vs য → expect a much lower fit.
show('[2] প  →(180°)→  য   (should NOT match)',
  matchGlyphs(glyphP, glyphY, { transform: TRANSFORM_180 }));

// 3) Fragment: drop প.hook_r from the source → partial glyph vs full অ.
//    Coverage penalty should lower the score vs case 1, matched strokes stay tight.
show('[3] প fragment (no hook_r)  →(180°)→  অ   (fragment match)',
  matchGlyphs(glyphP, glyphA, {
    transform: TRANSFORM_180,
    sourceStrokes: ['প.matra', 'প.stem_l', 'প.bowl'],
  }));

console.log('\nDone. Case [1] should be ~1.0, case [2] clearly lower, case [3] between.\n');
