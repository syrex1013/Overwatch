#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { defaultModel, locate, readImage } from './lib/locate.mjs';
import { analyze, analyzeLublin } from './lib/analysis.mjs';

const usage = `Usage: imageosint [--json] [--model PROVIDER/MODEL:free] <image>

Ranks likely locations for a JPEG, PNG, or WebP image up to 12 MiB.
Uses the local Lublin reference index when available, otherwise sends the image through OMP.

  --json         Print machine-readable results
  --lublin       Analyze against Lublin galleries locally
  --forensics    Attach image-authenticity signals (weak heuristics, not proof)
  --model MODEL  Use this free OMP model directly (fallback default: ${defaultModel})
  -h, --help     Show this help`;

const formatPoint = (candidate) => (candidate.latitude != null && candidate.longitude != null
  ? `${candidate.latitude.toFixed(4)}, ${candidate.longitude.toFixed(4)}`
  : 'unknown');

async function main() {
  let args;
  try {
    args = parseArgs({
      allowPositionals: true,
      options: {
        help: { type: 'boolean', short: 'h' },
        json: { type: 'boolean' },
        lublin: { type: 'boolean' },
        forensics: { type: 'boolean' },
        model: { type: 'string' },
      },
    });
  } catch (error) {
    console.error(`${error.message}\n${usage}`);
    process.exitCode = 2;
    return;
  }

  const { values, positionals } = args;
  if (values.help) {
    console.log(usage);
    return;
  }
  if (positionals.length !== 1 || values.model?.trim() === '' || (values.lublin && values.model)) {
    console.error(usage);
    process.exitCode = 2;
    return;
  }

  const image = await readImage(positionals[0]);
  const result = values.lublin ? await analyzeLublin(image)
    : values.model ? await locate(image, values.model) : await analyze(image, { forensics: Boolean(values.forensics) });
  if (values.json) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  for (const [index, candidate] of result.candidates.entries()) {
    const evidence = candidate.source === 'reference' ? 'verified reference'
      : candidate.source === 'exif' ? 'EXIF GPS'
      : candidate.source === 'stamp' ? 'coordinates printed in the image'
      : candidate.source === 'gallery' ? 'local gallery match'
      : `${candidate.confidence} confidence`;
    console.log(`${index + 1}. ${candidate.place ?? formatPoint(candidate)} (${candidate.granularity}, ${evidence})`);
    console.log(`   ${candidate.reason}`);
    if (candidate.latitude != null && candidate.longitude != null) {
      const radius = candidate.radius ? ` ±${candidate.radius} m` : '';
      console.log(`   ${candidate.latitude}, ${candidate.longitude}${radius}`);
    }
    console.log(`   ${candidate.mapUrl}`);
    if (candidate.reference) console.log(`   Reference: ${candidate.reference.source}`);
  }
  if (!result.candidates.length) {
    console.log('No defensible location candidates.');
    if (result.stages?.length) {
      console.log(`\nStages\n${result.stages.map((stage) => `- ${stage.stage}: ${stage.status}${stage.error ? ` (${stage.error})` : ''}`).join('\n')}`);
    }
  }
  if (result.clues.length) console.log(`\nVisual clues\n${result.clues.map((clue) => `- ${clue}`).join('\n')}`);
  console.log(`\nUncertainty\n${result.uncertainty}`);
}

main().catch((error) => {
  console.error(`imageosint: ${error.message}`);
  process.exitCode = 1;
});
