/**
 * The "at ..." lines of an error's stack: where it happened, without the
 * message. A message can quote input (a JSON parse error quotes the text it
 * failed on) and can span several lines, so filtering by line shape is the
 * only safe way to drop it.
 */
export function stackFrames(error: unknown): string | undefined {
  if (!(error instanceof Error) || typeof error.stack !== 'string') return undefined;
  const frames = error.stack.split('\n').filter((line) => /^\s+at /.test(line));
  return frames.length > 0 ? frames.join('\n') : undefined;
}
