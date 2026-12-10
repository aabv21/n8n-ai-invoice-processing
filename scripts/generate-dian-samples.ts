// Regenerates the synthetic DIAN e-invoice ZIPs in samples/dian/ and the result each one should
// produce. Run it with the same base date as `pnpm run samples` before a demo, so their due dates
// fall in the summary's "due in the next 7 days" too.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DateTime } from 'luxon';
import { parseBaseDate } from './generate-samples.ts';
import { DIAN_SAMPLES, dianExpectations, renderDianZip } from './lib/dian-samples.ts';

export async function generateDianSamples(opts: { baseDate: string; outDir: string }): Promise<void> {
  // The expectations read Luxon's `DateTime` off the global, as in the Code-node sandbox.
  globalThis.DateTime = DateTime;
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- outDir is this script's own fixed samples/dian directory, not user input
  mkdirSync(opts.outDir, { recursive: true });
  for (const sample of DIAN_SAMPLES) {
    const path = join(opts.outDir, sample.file);
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- path is built from this script's own fixed sample file names, not user input
    writeFileSync(path, await renderDianZip(sample, opts.baseDate));
    console.log(path);
  }
  const payload = { base_date: opts.baseDate, samples: dianExpectations(opts.baseDate) };
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- the path is this script's own fixed output file name, not user input
  writeFileSync(join(opts.outDir, 'expected.json'), `${JSON.stringify(payload, null, 2)}\n`);
}

async function main(): Promise<void> {
  await generateDianSamples({ baseDate: parseBaseDate(process.argv.slice(2)), outDir: 'samples/dian' });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  });
}
