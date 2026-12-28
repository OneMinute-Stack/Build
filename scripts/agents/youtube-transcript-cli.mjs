import { extractTranscript } from './youtube-transcript.mjs';
try {
  const result = await extractTranscript(process.argv[2], process.argv[3] || 'en');
  const output = JSON.stringify(result);
  if (Buffer.byteLength(output) > 8_000_000) throw new Error('Transcript exceeds the supported size.');
  process.stdout.write(output);
} catch (error) {
  process.stdout.write(JSON.stringify({ error: String(error.message || error).slice(0, 1000) }));
  process.exitCode = 1;
}
