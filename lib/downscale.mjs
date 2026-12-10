import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

// (tool, argv builder) in preference order. `-Z` is sips' "longest edge" flag;
// ImageMagick's `>` suffix means "shrink only, never enlarge".
const tools = [
  ['sips', (input, output, edge) => ['-Z', String(edge), input, '--out', output]],
  ['magick', (input, output, edge) => [input, '-resize', `${edge}x${edge}>`, output]],
  ['convert', (input, output, edge) => [input, '-resize', `${edge}x${edge}>`, output]],
];

export const shrinkThreshold = 200 * 1024;

/**
 * Free vision models routinely blow their deadline on a full-size phone upload
 * and answer the same frame in half a minute at 768 px, so the image is shrunk
 * before it goes to the model. Best-effort by design: with no image tool
 * available, or a format the tool refuses, the original bytes are used.
 */
export async function shrinkImage(image, longestEdge = 768) {
  if (!image?.bytes || image.bytes.length <= shrinkThreshold) return image;
  const extension = image.extension === 'jpeg' ? 'jpg' : image.extension;
  const directory = await mkdtemp(join(tmpdir(), 'imageosint-shrink-'));
  try {
    const input = join(directory, `input.${extension}`);
    const output = join(directory, `output.${extension}`);
    await writeFile(input, image.bytes, { mode: 0o600 });
    for (const [tool, build] of tools) {
      try {
        await run(tool, build(input, output, longestEdge), { timeout: 15_000, maxBuffer: 1024 * 1024 });
      } catch (error) {
        // A missing tool is worth trying the next one for; a tool that exists but
        // refused this file will refuse it everywhere, so keep the original bytes.
        if (error.code === 'ENOENT') continue;
        return image;
      }
      const shrunk = await readFile(output);
      return shrunk.length && shrunk.length < image.bytes.length
        ? { bytes: shrunk, extension: image.extension }
        : image;
    }
    return image;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
