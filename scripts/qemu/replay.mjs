// Run on the guest PTY after playback. Pace repeated JPEG transfers by the
// terminal's parser acknowledgement, independent of the video frame rate.
import { readFileSync, writeFileSync } from 'node:fs';
import * as kitty from '../../lib/kitty.js';

const frames = [0, 1].map(i => readFileSync(`frame${i}.jpg`, 'base64'));
const samples = [];
process.stdin.setRawMode(true);
kitty.setDisplaySize(100, 35);
let reply = '';
async function ack() {
  const timeout = setTimeout(() => { throw new Error('Missing DA1'); }, 2000);
  try {
    for await (const chunk of process.stdin.iterator({ destroyOnReturn: false })) {
      reply += chunk;
      if (/\x1b\[\?[\d;]*c/.test(reply)) return;
    }
    throw new Error('Terminal closed');
  } finally {
    clearTimeout(timeout);
  }
}

try {
  process.stdout.write(kitty.fileProbeQuery() + '\x1b[c');
  await ack();
  kitty.checkFileProbeReply(reply);
  kitty.finishTransportProbe();
  for (let i = 0; i < 330; i++) {
    reply = '';
    const start = performance.now();
    kitty.sendFrame(frames[i % 2]);
    const sent = performance.now();
    await ack();
    const end = performance.now();
    kitty.frameAcknowledged();
    if (i >= 30) samples.push({ send: sent - start, ack: end - start });
  }
  writeFileSync('replay.json', JSON.stringify({ transport: kitty.transport, samples }));
} finally {
  kitty.clearScreen();
  kitty.cleanup();
  process.stdin.setRawMode(false);
  process.stdin.pause();
}
