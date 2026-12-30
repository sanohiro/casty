// Raw CDP browser control
// Runtime.enable must never be sent

import { installPageCopy, MAX_CLIPBOARD_CHARS } from './page-copy.js';
import { installWheelGuard } from './swipe.js';
import { installSelectPicker, pickerCheck } from './pickers.js';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { sameFrameData } from './frame-data.js';
import { CDPClient } from './cdp.js';
import { launchChrome } from './chrome.js';
import { loadConfig } from './config.js';
import { mouseTraceFile, traceMouse, tracePerformance } from './trace.js';
import { DOWNLOAD_DIR } from './downloads.js';

const DEFAULT_CHROME_VERSION = '146.0.7680.80';

// Platform-specific identity (must match real OS to avoid TLS/TCP fingerprint mismatch)
const PLATFORM = process.platform === 'darwin'
  ? { ua: 'Macintosh; Intel Mac OS X 10_15_7', nav: 'MacIntel',
      uaPlatform: 'macOS', uaPlatformVersion: '15.0.0',
      glVendor: 'Google Inc. (Apple)', glRenderer: 'ANGLE (Apple, Apple M1, OpenGL 4.1)' }
  : { ua: `X11; Linux ${process.arch === 'arm64' ? 'aarch64' : 'x86_64'}`,
      nav: `Linux ${process.arch === 'arm64' ? 'aarch64' : 'x86_64'}`,
      uaPlatform: 'Linux', uaPlatformVersion: '',
      glVendor: 'Google Inc. (Intel)', glRenderer: 'ANGLE (Intel, Mesa Intel UHD Graphics, OpenGL 4.5)' };

const buildUserAgent = (v) =>
  `Mozilla/5.0 (${PLATFORM.ua}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${v} Safari/537.36`;
const PROFILE_DIR = join(homedir(), '.casty', 'profile');
// Screencast settings (low-res stream for change detection)
const SCREENCAST_SCALE     = 4;    // Downscale factor (1/4 resolution)
const SCREENCAST_NTH_FRAME = 1;    // Every frame (no decimation, faster change detection)

// Capture control
const CAPTURE_MIN_INTERVAL = 50;   // ms (~20fps)

// Motion mode: while the user scrolls, drags or moves the pointer, show screencast frames
// directly instead of capturing. Unconstrained, a PNG screencast is DPR-aware
// and pixel-identical to captureScreenshot (possibly one row taller), and its
// frames are encoded in a pipeline outside the viewport queue: ~20 fps while
// scrolling a photo-like Retina page against ~5 with captures, and pointer
// input no longer waits behind captures. One capture restores the exact frame
// when motion stops.
// After a few idle seconds a single wheel notch is also faster this way
// (~115 ms against ~150 ms with a capture). Pointer movement starts the
// stream before a scroll, and the hold keeps it between notches; a stream
// restart costs a frame. Captures and the stream are never run together:
// both slow down (~150 ms each).
const MOTION_HOLD    = 2000;       // ms after the last scroll/drag/pointer input
const MOTION_MAX_DIM = 4096;       // device px: above native, so frames are not resized (8192 gave blank frames)

// Build stealth script with locale-dependent language settings
// lang: primary language (e.g. "ja", "en-US")
function buildStealthScript(lang, { media = false, mediaPort = 0 } = {}) {
  // Build Accept-Language style list: primary, then en-US/en fallbacks
  const languages = [lang];
  if (lang !== 'en-US' && lang !== 'en') {
    languages.push('en-US', 'en');
  } else if (lang === 'en-US') {
    languages.push('en');
  }
  const langArray = JSON.stringify(languages);

  return `
(${installSelectPicker})();
(${installWheelGuard})();
(${installPageCopy})(${MAX_CLIPBOARD_CHARS});
// Pointer capture can turn a canceled release into a trusted click even
// with clickCount zero. Only casty's cancellation lands above and left
// of the emulated screen. Keep pointerup and mouseup for game controls.
for (const type of ['click', 'auxclick', 'dblclick']) {
  window.addEventListener(type, event => {
    if (event.isTrusted && event.screenX < 0 && event.screenY < 0) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }, true);
}
// navigator.plugins (headless exposes empty array)
Object.defineProperty(navigator, 'plugins', {
  get: () => {
    const arr = [
      { name: 'PDF Viewer', filename: 'internal-pdf-viewer', description: 'Portable Document Format', length: 1 },
      { name: 'Chrome PDF Viewer', filename: 'internal-pdf-viewer', description: 'Portable Document Format', length: 1 },
    ];
    arr.refresh = () => {};
    return arr;
  },
});

// navigator.mimeTypes
Object.defineProperty(navigator, 'mimeTypes', {
  get: () => {
    const arr = [
      { type: 'application/pdf', suffixes: 'pdf', description: 'Portable Document Format' },
    ];
    arr.refresh = () => {};
    return arr;
  },
});

// navigator.languages (derived from system locale or config)
Object.defineProperty(navigator, 'languages', {
  get: () => ${langArray},
});

// navigator.language
Object.defineProperty(navigator, 'language', {
  get: () => ${JSON.stringify(lang)},
});

// window.chrome (undefined in headless)
if (!window.chrome) {
  window.chrome = {
    app: { isInstalled: false, InstallState: { DISABLED: 'disabled', INSTALLED: 'installed', NOT_INSTALLED: 'not_installed' }, RunningState: { CANNOT_RUN: 'cannot_run', READY_TO_RUN: 'ready_to_run', RUNNING: 'running' } },
    runtime: { OnInstalledReason: {}, OnRestartRequiredReason: {}, PlatformArch: {}, PlatformNaclArch: {}, PlatformOs: {}, RequestUpdateCheckStatus: {}, connect: function(){}, id: undefined, sendMessage: function(){} },
    csi: function() { return {}; },
    loadTimes: function() { return {}; },
  };
}

// Permissions API (headless behaves differently)
if (navigator.permissions?.query) {
  const origQuery = navigator.permissions.query.bind(navigator.permissions);
  navigator.permissions.query = (params) => {
    if (params.name === 'notifications') {
      return Promise.resolve({ state: Notification.permission === 'default' ? 'prompt' : Notification.permission });
    }
    return origQuery(params);
  };
}

// WebGL vendor/renderer (hide SwiftShader)
// 0x9245 = UNMASKED_VENDOR_WEBGL, 0x9246 = UNMASKED_RENDERER_WEBGL
if (globalThis.WebGLRenderingContext) {
  const getParam = WebGLRenderingContext.prototype.getParameter;
  WebGLRenderingContext.prototype.getParameter = function(p) {
    if (p === 0x9245) return ${JSON.stringify(PLATFORM.glVendor)};
    if (p === 0x9246) return ${JSON.stringify(PLATFORM.glRenderer)};
    return getParam.call(this, p);
  };
}

// navigator.connection (can be undefined in headless)
if (!navigator.connection) {
  Object.defineProperty(navigator, 'connection', {
    get: () => ({ effectiveType: '4g', rtt: 50, downlink: 10, saveData: false }),
  });
}

${media && mediaPort ? `
// getUserMedia with real device capture via ffmpeg WebSocket relay
if (window === top && isSecureContext && navigator.mediaDevices) {
  const MediaSocket = WebSocket;
  const NativePromise = Promise;
  const NativeSet = Set;
  const NativeWeakMap = WeakMap;
  const NativeMediaStream = MediaStream;
  const NativeDOMException = DOMException;
  const NativeBlob = Blob;
  const NativeUint8Array = Uint8Array;
  const NativeInt16Array = Int16Array;
  const mediaPermissions = new NativeSet();
  const query = navigator.permissions?.query;
  if (query) navigator.permissions.query = params => {
    if (params.name === 'camera' || params.name === 'microphone')
      return NativePromise.resolve({ state: mediaPermissions.has(params.name) ? 'granted' : 'prompt' });
    return query(params);
  };
  // The host delivers a fresh credential only to the current top-level document.
  let token;
  const credential = new NativePromise(resolve => {
    const early = window.__castyMediaCredential;
    const receive = value => {
      token = value;
      delete window.__castyMediaCredential;
      resolve();
    };
    if (typeof early === 'string') receive(early);
    else window.__castyMediaCredential = receive;
  });
  // Track ownership survives MediaStream wrappers and mixed-source clones.
  const trackOwners = new NativeWeakMap();
  const nativeStop = MediaStreamTrack.prototype.stop;
  const nativeClone = MediaStreamTrack.prototype.clone;
  const nativeStreamClone = MediaStream.prototype.clone;
  MediaStreamTrack.prototype.stop = function() {
    nativeStop.call(this);
    trackOwners.get(this)?.checkStopped();
  };
  MediaStreamTrack.prototype.clone = function() {
    const clone = nativeClone.call(this);
    trackOwners.get(this)?.watchTrack(clone);
    return clone;
  };
  const cloneTrack = MediaStreamTrack.prototype.clone;
  MediaStream.prototype.clone = function() {
    const tracks = this.getTracks();
    if (!tracks.some(t => trackOwners.has(t))) return nativeStreamClone.call(this);
    return new NativeMediaStream(tracks.map(t => cloneTrack.call(t)));
  };
  navigator.mediaDevices.getUserMedia = async (constraints = {}) => {
    const kinds = ['audio', 'video'].filter(kind => constraints[kind]);
    if (!kinds.length) throw new TypeError('Request audio or video.');
    await credential;
    const ws = new MediaSocket('ws://127.0.0.1:${mediaPort}/' + token + '/' + kinds.join('-'));
    ws.binaryType = 'arraybuffer';
    await new NativePromise((resolve, reject) => {
      ws.onopen = resolve;
      ws.onerror = ws.onclose = () => reject(new NativeDOMException('Device access denied', 'NotAllowedError'));
    });
    ws.onopen = ws.onerror = ws.onclose = null;
    for (const kind of kinds) mediaPermissions.add(kind === 'audio' ? 'microphone' : 'camera');
    const tracks = [];
    const capturing = new NativeSet(kinds);
    let pcmQueue, actx, proc, silence;
    function closeAudio() {
      if (!actx) return;
      if (silence) silence.disconnect();
      if (proc) { proc.onaudioprocess = null; proc.disconnect(); }
      pcmQueue = null;
      actx.close().catch(() => {});
      actx = null;
    }
    try {
      let canvas, ctx, vstream;
      if (constraints.video) {
        const dimension = (range, fallback) => {
          if (typeof range === 'number') return range > 0 ? range : fallback;
          const preferred = range?.ideal || range?.max || fallback;
          return range?.exact || Math.max(range?.min || 1, Math.min(range?.max || Infinity, preferred));
        };
        canvas = document.createElement('canvas');
        canvas.width = dimension(constraints.video.width, 640);
        canvas.height = dimension(constraints.video.height, 480);
        ctx = canvas.getContext('2d');
        vstream = canvas.captureStream(15);
        tracks.push(...vstream.getVideoTracks());
      }

      if (constraints.audio) {
        actx = new AudioContext({ sampleRate: 48000 });
        if (actx.state === 'suspended') actx.resume();
        pcmQueue = [];
        // Use 1 input channel to ensure onaudioprocess fires reliably
        proc = actx.createScriptProcessor(4096, 1, 1);
        // Feed silence into input to keep processor running
        silence = actx.createBufferSource();
        const silenceBuf = actx.createBuffer(1, 4096, 48000);
        silence.buffer = silenceBuf;
        silence.loop = true;
        silence.connect(proc);
        silence.start();
        // Chunk and processor sizes differ: consume samples across chunk boundaries
        let cur = null, pos = 0;
        proc.onaudioprocess = (e) => {
          const out = e.outputBuffer.getChannelData(0);
          let i = 0;
          while (i < out.length) {
            if (!cur || pos >= cur.length) {
              const next = pcmQueue.shift();
              if (!next) break;
              cur = new NativeInt16Array(next); pos = 0;
            }
            const n = Math.min(out.length - i, cur.length - pos);
            for (let k = 0; k < n; k++) out[i + k] = cur[pos + k] / 32768;
            i += n; pos += n;
          }
          if (i < out.length) out.fill(0, i);
        };
        const dest = actx.createMediaStreamDestination();
        proc.connect(dest);
        tracks.push(...dest.stream.getAudioTracks());
      }

      // Keep at most the newest pending frame if decoding falls behind capture.
      let decoding = false, nextFrame;
      async function drawVideo(payload) {
        nextFrame = payload;
        if (decoding) return;
        decoding = true;
        try {
          while (nextFrame && !closed && capturing.has('video')) {
            const frame = nextFrame;
            nextFrame = null;
            let bmp;
            try { bmp = await createImageBitmap(new NativeBlob([frame], { type: 'image/jpeg' })); }
            catch { continue; }
            try { if (!closed && capturing.has('video')) ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height); }
            finally { bmp.close(); }
          }
        } catch { /* The next frame can recover from an invalid image. */ }
        finally { decoding = false; }
      }
      ws.onmessage = (e) => {
        const buf = new NativeUint8Array(e.data);
        const type = buf[0];
        const payload = buf.subarray(1);
        if (type === 1 && capturing.has('video') && canvas) {
          void drawVideo(payload);
        } else if (type === 2 && pcmQueue) {
          if (pcmQueue.length >= 10) pcmQueue.shift();
          pcmQueue.push(payload.slice().buffer);
        }
      };

      const ownedTracks = new NativeSet();
      let closed = false;
      function cleanup() {
        if (closed) return;
        closed = true;
        nextFrame = null;
        window.removeEventListener('pagehide', cleanup);
        ws.onmessage = null;
        for (const track of ownedTracks) {
          track.removeEventListener('ended', checkStopped);
          nativeStop.call(track);
          trackOwners.delete(track);
        }
        ownedTracks.clear();
        closeAudio();
        ws.close();
      }
      function checkStopped() {
        const liveKinds = new NativeSet();
        for (const track of ownedTracks) {
          if (track.readyState === 'live') liveKinds.add(track.kind);
          else {
            ownedTracks.delete(track);
            trackOwners.delete(track);
            track.removeEventListener('ended', checkStopped);
          }
        }
        if (!liveKinds.size) { cleanup(); return; }
        for (const kind of capturing) {
          if (liveKinds.has(kind)) continue;
          capturing.delete(kind);
          if (kind === 'audio') closeAudio();
          if (ws.readyState === MediaSocket.OPEN) ws.send('stop-' + kind);
        }
      }
      function watchTrack(track) {
        ownedTracks.add(track);
        trackOwners.set(track, owner);
        track.addEventListener('ended', checkStopped);
        return track;
      }
      const owner = { watchTrack, checkStopped };
      const stream = new NativeMediaStream(tracks.map(watchTrack));
      ws.addEventListener('close', cleanup);
      window.addEventListener('pagehide', cleanup, { once: true });
      return stream;
    } catch (error) {
      for (const track of tracks) nativeStop.call(track);
      closeAudio();
      ws.close();
      throw error;
    }
  };
  navigator.mediaDevices.enumerateDevices = () => NativePromise.resolve([
    { deviceId: 'default', kind: 'audioinput', label: 'Default Microphone', groupId: 'default' },
    { deviceId: 'default', kind: 'videoinput', label: 'Default Camera', groupId: 'default' },
    { deviceId: 'default', kind: 'audiooutput', label: 'Default Speaker', groupId: 'default' },
  ]);
}
` : ''}${process.platform === 'darwin' ? `
// Chrome on macOS rubber-bands at the top and bottom on every wheel event
// past the edge; without a trackpad phase each one bounces separately, and
// the frames shake. Zero specificity: a page's own setting wins. The x axis
// stays: horizontal swipe navigation needs overscroll-behavior-x: auto.
if (window === top) try {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(':where(:root) { overscroll-behavior-y: none }');
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
} catch {}
` : ''}
`;
}

// Chrome supplies the HTTP quality weights for these language tags.
function buildAcceptLanguage(lang) {
  if (lang === 'en-US') return 'en-US,en';
  if (lang === 'en') return 'en';
  return `${lang},en-US,en`;
}

// HTTP → JSON (using global fetch)
async function fetchJson(url, method = 'GET') {
  try {
    const res = await fetch(url, { method });
    if (!res.ok) return null;
    return await res.json();
  } catch { return null; }
}

// Keep native scale fixed; viewport updates preserve capture scale after resize.
export async function startBrowser(zoom = 1, headlessShellPath = '', signal) {
  return launchChrome({
    userDataDir: PROFILE_DIR, headlessShellPath, signal,
    args: [`--force-device-scale-factor=${zoom}`],
  });
}

// Phase 2: CDP connection + page setup (navigation is done by the caller)
// Tries /json/new first, then /json/list, then Target.createTarget via browser CDP
export async function setupPage({ port, wsUrl, version }, { width, height, zoom = 1, nativeScale = zoom, targetId, session, onConnect, mediaPort = 0, mediaTab } = {}) {
  const config = loadConfig();
  const lang = config.language;
  const baseUrl = `http://127.0.0.1:${port}`;

  // Version lookup and page creation are independent: run them together.
  // /json/new requires PUT since Chrome 111 (GET returns 405).
  let [versionInfo, target] = await Promise.all([
    version ? { Browser: version } : fetchJson(`${baseUrl}/json/version`),
    targetId ? { id: targetId, webSocketDebuggerUrl: `ws://127.0.0.1:${port}/devtools/page/${targetId}` }
      : fetchJson(`${baseUrl}/json/new?about:blank`, 'PUT'),
  ]);
  const chromeVersion = versionInfo?.Browser?.replace(/^.*\//, '') || DEFAULT_CHROME_VERSION;
  const userAgent = buildUserAgent(chromeVersion);

  if (!target?.webSocketDebuggerUrl) {
    // Check /json/list for existing pages
    const targets = await fetchJson(`${baseUrl}/json/list`);
    target = targets?.find(t => t.type === 'page');
  }
  if (!target?.webSocketDebuggerUrl) {
    // Fallback: create page via browser CDP (headless-shell needs this)
    const browserClient = new CDPClient();
    await browserClient.connect(wsUrl);
    const { targetId } = await browserClient.send('Target.createTarget', { url: 'about:blank' })
      .finally(() => browserClient.close());
    // Construct WS URL directly from targetId (avoids extra /json/list HTTP request)
    target = { id: targetId, webSocketDebuggerUrl: `ws://127.0.0.1:${port}/devtools/page/${targetId}` };
  }

  const client = session || new CDPClient();
  if (!session) await client.connect(target.webSocketDebuggerUrl);
  let documentGeneration = 0;
  const onFrameNavigated = mediaTab ? async ({ frame }) => {
    if (frame.parentId) return;
    const origin = frame.securityOrigin;
    const generation = ++documentGeneration;
    let token;
    try { token = await mediaTab.navigate(origin); } catch { return; }
    if (!token || generation !== documentGeneration) return;
    // Navigation can overtake evaluation. A credential for the old document
    // is invalidated, and a different origin must never receive the new one.
    client.send('Runtime.evaluate', { expression: `(() => {
      if (location.origin !== ${JSON.stringify(origin)} || !isSecureContext) return;
      const deliver = window.__castyMediaCredential;
      if (typeof deliver === 'function') deliver(${JSON.stringify(token)});
      else window.__castyMediaCredential = ${JSON.stringify(token)};
    })()` }).catch(() => {});
  } : null;

  const cssWidth = Math.round(width / zoom);
  const cssHeight = Math.round(height / zoom);

  // Run CDP commands in parallel (all must complete before navigation)
  try {
    if (onConnect) await onConnect(client, target.id);
    if (onFrameNavigated) client.on('Page.frameNavigated', onFrameNavigated);
    await Promise.all([
      client.send('Page.enable'),
      client.setViewport({ width: cssWidth, height: cssHeight, zoom, nativeScale }),
      client.send('Network.setUserAgentOverride', {
        userAgent: userAgent, platform: PLATFORM.nav,
        acceptLanguage: buildAcceptLanguage(lang),
        userAgentMetadata: {
          brands: [
            { brand: 'Chromium', version: chromeVersion.split('.')[0] },
            { brand: 'Google Chrome', version: chromeVersion.split('.')[0] },
            { brand: 'Not-A.Brand', version: '99' },
          ],
          fullVersionList: [
            { brand: 'Chromium', version: chromeVersion },
            { brand: 'Google Chrome', version: chromeVersion },
            { brand: 'Not-A.Brand', version: '99.0.0.0' },
          ],
          platform: PLATFORM.uaPlatform,
          platformVersion: PLATFORM.uaPlatformVersion,
          architecture: process.arch === 'arm64' ? 'arm' : 'x86',
          bitness: '64',
          model: '',
          mobile: false,
          wow64: false,
        },
      }),
      client.send('Page.addScriptToEvaluateOnNewDocument', { source: buildStealthScript(lang, { media: config.media && !!mediaTab, mediaPort }) }),
      // A navigation may hold setup responses until the attached target resumes.
      // Queue the document script on that same session before resuming it.
      session?.send('Runtime.runIfWaitingForDebugger'),
      client.send('Browser.setDownloadBehavior', {
        behavior: 'allowAndName', downloadPath: DOWNLOAD_DIR,
        eventsEnabled: true,
      }),
      // Headless cancels a file chooser: casty asks for the path instead
      client.send('Page.setInterceptFileChooserDialog', { enabled: true }).catch(() => {}),
    ]);
  } catch (err) {
    if (onFrameNavigated) client.off('Page.frameNavigated', onFrameNavigated);
    if (!session) client.close();
    throw err;
  }

  client.takePageCopy = async () => {
    const { result } = await client.send('Runtime.evaluate', {
      expression: 'window.__castyTakeCopy?.()', awaitPromise: true, returnByValue: true,
    }, 1000);
    return result?.value;
  };
  client.nativePickerOpen = async () => {
    const { result } = await client.send('Runtime.evaluate', { expression: pickerCheck, returnByValue: true });
    return result?.value === true;
  };
  return { client, cssWidth, cssHeight, targetId: target.id };
}

// Adaptive frame capture with quality refinement:
//
// Screencast at 1/4 resolution as change-detection trigger,
// then Page.captureScreenshot for full DPR-aware hi-res frame.
// CAPTURE_MIN_INTERVAL throttles to keep CPU usage low.
//
// Adaptive format (JPEG → PNG refinement):
//   During rapid updates: JPEG for speed (3-5x smaller than PNG)
//   After activity stops: PNG refinement for crisp text (lossless)
//   Only active when format='jpeg'; PNG mode is already lossless.
//
// Motion mode (noteMotion): direct screencast frames are shown as
// they arrive; captures are neither started nor shown meanwhile, so a late
// capture can never replace a newer frame.
//
// format: 'jpeg' (file transfer, adaptive) or 'png' (inline, always lossless)
// motion: start in motion mode (after a resize: show the full-resolution
// stream's first frame instead of waiting for a capture)
// Adaptive motion keeps the CSS viewport and DPR fixed. A true onFrame result
// means a newer full frame displaced an unsent one.
export async function startScreencast(client, {
  width, height, onFrame, format = 'png', quality = 85, playback = true,
  motion: startMoving = false, zoom = 1, displayScale = zoom, nativeScale = zoom, adaptiveResolution = false,
  paused = () => false,
}) {
  const adaptive = adaptiveResolution && displayScale >= 1.5 && zoom > 1 && Math.max(width, height) * zoom <= MOTION_MAX_DIM;
  // A screencast cap resamples an already rendered image. For PNG, draw
  // the smaller surface directly. JPEG keeps the existing encoder caps.
  const surface = adaptive && format === 'png';
  let surfaceScale = 1, surfaceFailed = false, mismatches = 0;
  let checkedHeader = null;
  let repair;
  async function resizeSurface(next) {
    // Even a rejected second viewport command may have changed geometry.
    surfaceScale = null;
    // A page that blocks its renderer must not hold up a tab switch.
    await client.setViewport({ width, height, zoom, nativeScale, renderScale: next }, 1000);
    surfaceScale = next;
    repair = null;
    checkedHeader = '';
  }
  let capturing = false;
  let lastCaptureTime = 0;
  let throttleTimer = null;
  let refineTimer = null;
  let verifyTimer = null, ignoreEchoUntil = 0, previews = 0;
  function cancelVerification() {
    clearTimeout(verifyTimer);
    verifyTimer = null;
  }

  // A tiny change can disappear in the quarter-size JPEG. Verify once
  // after a burst. A screenshot can itself trigger an identical preview.
  function verifyPreview() {
    // The first one is the capture's own echo, however late it comes. Another
    // may show a change painted after the picture was taken.
    if (capturing) {
      previews++;
      ignoreEchoUntil = 0;
      return;
    }
    if (Date.now() < ignoreEchoUntil) {
      ignoreEchoUntil = 0;
      return;
    }
    if (verifyTimer) return;
    verifyTimer = setTimeout(() => {
      verifyTimer = null;
      if (stopped || motion || capturing || paused()) return;
      lastCaptureTime = Date.now();
      void takeScreenshot('verify');
    }, 110);
  }
  let forcePending = false;
  let changePending = false;
  let stopped = false;
  let lastScreencastFrame = null;
  let lastCastSize = '', lastCastAt;
  let lastFrameTime, lastFrameSession;
  let lastCastPosition = '', shownPosition = '';
  function showFrame(data, position) {
    const moved = !!shownPosition && position !== shownPosition;
    shownPosition = position;
    // Never compare a reduced image with the full-resolution base.
    const dropped = onFrame(data, moved || scale !== shownScale);
    shownScale = scale;
    return dropped;
  }
  // Motion mode: entered on scroll/drag input, left MOTION_HOLD after the last
  let motion = startMoving;
  let castStream = motion ? 'motion' : 'detect';  // stream whose frames are trusted (null while switching)
  let castSwitch = Promise.resolve(), retryTimer;
  let scale = 1, runningScale = 1, shownScale = 1, restoreTimer;
  const floor = Math.max(1 / zoom, 1 / displayScale, 0.5);
  let drops = 0, firstDrop = 0, lastPressure = 0;
  let fullSize = 0, ineffective = false, skipMiddle = false;

  function adapt(dropped, bytes) {
    // At native scale only a displaced frame or a pending idle reset matters.
    if (scale === 1 && !dropped && !ineffective) return;
    const now = Date.now();
    const previous = scale;
    // Resampling flat artwork can add colors and make a PNG larger.
    // Try the lowest cap once, then stay native until this burst ends.
    if (scale < 1 && bytes >= fullSize * 0.9) {
      // Avoid oscillating between a useful floor and an expensive 75% cap.
      skipMiddle = true;
      ineffective = scale === floor;
      scale = ineffective ? 1 : floor;
      lastPressure = now;
    } else if (!ineffective && dropped) {
      lastPressure = now;
      if (!drops || now - firstDrop > 250) {
        firstDrop = now;
        drops = 0;
      }
      if (++drops >= 3) {
        if (scale === 1) fullSize = bytes;
        scale = skipMiddle ? floor : Math.max(floor, scale - 0.25);
        drops = 0;
      }
    } else if (scale < 1 && now - lastPressure >= 1500) {
      scale = !skipMiddle && scale < 0.75 ? 0.75 : 1;
      lastPressure = now;
    }
    if (scale !== previous) {
      drops = 0;
      traceMouse('cast-resolution', { scale, bytes, fullSize, ineffective });
      switchStream();
    }
    clearTimeout(restoreTimer);
    if (scale < 1) restoreTimer = setTimeout(redraw, 250);
    else if (ineffective) restoreTimer = setTimeout(() => {
      ineffective = skipMiddle = false;
      drops = 0;
    }, 250);
  }
  let modeGen = 0;        // bumped on mode switches and stream frames; older captures are dropped
  let lastMotion = 0;
  // Sustained changes (e.g. video) benefit from the direct stream
  // even without input. Ignore occasional updates such as a blinking caret.
  let lastChange = 0, rapidChanges = 0;
  function trackPlayback() {
    const now = Date.now();
    rapidChanges = now - lastChange <= 100 ? rapidChanges + 1 : 1;
    lastChange = now;
    if (rapidChanges >= 6) noteMotion(true);
  }
  let motionTimer = null;
  const START_RETRIES = 20, START_RETRY_MS = 25;

  // Fast capture opts (configured format)
  const fastOpts = { format, optimizeForSpeed: true, captureBeyondViewport: false };
  if (format === 'jpeg') fastOpts.quality = quality;

  // PNG refinement opts (lossless, for crisp text after activity stops)
  const REFINE_DELAY = 500; // ms after last frame update
  const refineOpts = format === 'jpeg'
    ? { format: 'png', optimizeForSpeed: true, captureBeyondViewport: false }
    : null;

  // PNG refinement: capture one lossless frame after activity settles
  async function refineCapture() {
    if (stopped || capturing || motion || paused()) return; // refinement waits for the exit capture
    capturing = true;
    previews = 0;
    ignoreEchoUntil = 0;
    const gen = modeGen, position = lastCastPosition;
    try {
      const { data } = await client.send('Page.captureScreenshot', refineOpts);
      if (!stopped && data && gen === modeGen) {
        if (!previews) ignoreEchoUntil = Date.now() + 100;
        showFrame(data, position);
      }
    } catch {}
    lastCaptureTime = Date.now();
    capturing = false;
    if (!runPendingCapture() && previews > 1) verifyPreview();
  }

  function scheduleRefine() {
    if (stopped || !refineOpts) return;
    clearTimeout(refineTimer);
    refineTimer = setTimeout(refineCapture, REFINE_DELAY);
  }

  async function capture() {
    if (stopped || motion || paused()) return;
    if (capturing) {
      changePending = true;
      return;
    }

    const now = Date.now();
    const elapsed = now - lastCaptureTime;
    if (elapsed < CAPTURE_MIN_INTERVAL) {
      if (!throttleTimer) {
        throttleTimer = setTimeout(() => {
          throttleTimer = null;
          capture();
        }, CAPTURE_MIN_INTERVAL - elapsed);
      }
      return;
    }

    lastCaptureTime = now;
    return takeScreenshot('screencast');
  }

  async function takeScreenshot(reason) {
    // A forced refresh also covers any preview waiting for its time slot.
    // A change arriving during this capture still sets changePending.
    const scheduled = throttleTimer !== null;
    if (scheduled) {
      clearTimeout(throttleTimer);
      throttleTimer = null;
    }
    cancelVerification();
    capturing = true;
    previews = 0;
    ignoreEchoUntil = 0;
    const gen = modeGen, position = lastCastPosition;
    traceMouse('capture-start', { reason });
    try {
      const { data } = await client.send('Page.captureScreenshot', fastOpts);
      if (!data) throw new Error('Empty screenshot');
      traceMouse('capture-done', { reason, bytes: data.length, stopped });
      if (!stopped && gen === modeGen) {
        if (!previews && reason === 'verify') ignoreEchoUntil = Date.now() + 100;
        showFrame(data, position);
      }
    } catch (err) {
      // Retry on the next notification even if its preview is unchanged.
      if (gen === modeGen) {
        lastScreencastFrame = null;
        if (scheduled) changePending = true;
      }
      traceMouse('capture-error', { reason, message: err.message });
    }
    if (reason === 'input') lastCaptureTime = Date.now();
    capturing = false;
    if (runPendingCapture()) return;
    if (previews > 1) verifyPreview();
    scheduleRefine();
  }

  // While the address bar hides the page, do not let Chrome encode at full rate.
  const heldAcks = [];
  let ackTimer = null, suspended = false;
  function releaseAcks() {
    // Let a lone notification drain. With sendLastFrame, holding ACKs
    // alone still makes Chrome copy each paint into a replacement bitmap.
    if (heldAcks.length > 1 && paused()) {
      if (!suspended) {
        suspended = true;
        switchStream();
      }
      ackTimer = setTimeout(releaseAcks, 250);
      return;
    }
    clearTimeout(ackTimer);
    ackTimer = null;
    if (suspended) {
      // A confirmed stop discarded the pending bitmap. The next start
      // resets Chrome's in-flight count and assigns a new session ID.
      if (castStream === 'suspended') heldAcks.length = 0;
      suspended = false;
      switchStream();
    }
    for (const sessionId of heldAcks.splice(0)) client.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
  }

  function onScreencastFrame({ data, sessionId, metadata }) {
    const receivedAt = mouseTraceFile ? performance.now() : undefined;
    const position = `${metadata?.scrollOffsetX},${metadata?.scrollOffsetY},${metadata?.offsetTop},${metadata?.pageScaleFactor},${metadata?.deviceWidth},${metadata?.deviceHeight}`;
    if (mouseTraceFile) {
      const size = `${metadata?.deviceWidth},${metadata?.deviceHeight}`;
      if (size !== lastCastSize) {
        lastCastSize = size;
        traceMouse('screencast-viewport', { width: metadata?.deviceWidth, height: metadata?.deviceHeight });
      }
      if (position !== lastCastPosition) {
        traceMouse('screencast-position', { x: metadata?.scrollOffsetX, y: metadata?.scrollOffsetY, offsetTop: metadata?.offsetTop, scale: metadata?.pageScaleFactor });
      }
    }
    // Chrome can finish an old encode after restart and attach the new
    // session ID. A motion PNG must not trigger an idle screenshot, and
    // a detection JPEG cannot be displayed by a PNG-only terminal.
    const wrongFormat = motion ? format === 'png' && data?.startsWith('/9j/')
      : modeGen !== 0 && data?.startsWith('iVBORw0KGgo');
    if (castStream !== (motion ? 'motion' : 'detect') || (motion && scale !== runningScale) || wrongFormat) {
      traceMouse('cast-drop', { stream: castStream });
      client.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
      return;
    }
    // Parallel encodes can finish in reverse order. Compare only Chrome's
    // own monotonic timestamps within the same visible motion stream.
    const frameTime = Number.isFinite(metadata?.monotonicTimestamp) ? metadata.monotonicTimestamp : undefined;
    if (motion && sessionId === lastFrameSession && frameTime < lastFrameTime) {
      traceMouse('cast-drop', { stream: castStream, reason: 'out-of-order' });
      client.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
      return;
    }
    // Headless can reset the widget on fullscreen entry and exit while the
    // CSS viewport stays intact. Repair once per unexpected size, even when
    // the stream is capped. Allow for rounding in native device pixels.
    const w = metadata?.deviceWidth, h = metadata?.deviceHeight;
    const expected = client.visibleSize;
    if (expected && w > 0 && h > 0) {
      if (Math.abs(w - expected.width) <= 2 && Math.abs(h - expected.height) <= 2) {
        repair = null;
      } else {
        if (repair?.width !== w || repair.height !== h) {
          const attempt = repair = { width: w, height: h, pending: true };
          traceMouse('cast-restore-size', expected);
          client.send('Emulation.setVisibleSize', expected).catch(() => {}).finally(() => {
            attempt.pending = false;
          });
        }
        // Drain stale frames during repair. Resume even if Chrome rejects it.
        if (repair.pending) {
          client.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
          return;
        }
      }
    }
    // Old encodes can arrive after a stream restart. Acknowledge them
    // without using their size to judge the new scale's savings.
    if (motion && checkedHeader !== null && data?.length >= 32 &&
        (!checkedHeader || !data.startsWith(checkedHeader)) && data.startsWith('iVBORw0KGgo')) {
      const prefix = data.slice(0, 32);
      const header = Buffer.from(prefix, 'base64');
      const tolerance = Math.ceil(nativeScale);
      if (header.length === 24 &&
          (Math.abs(header.readUInt32BE(16) - width * zoom * scale) > tolerance ||
           Math.abs(header.readUInt32BE(20) - height * zoom * scale) > tolerance)) {
        client.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
        if (++mismatches >= 3) {
          if (scale === 1) checkedHeader = null;
          surfaceFailed = true;
          redraw();
        }
        return;
      }
      checkedHeader = header.toString('base64'); // Avoid retaining the full frame through a slice.
      mismatches = 0;
    }
    if (paused()) {
      heldAcks.push(sessionId);
      ackTimer ??= setTimeout(releaseAcks, 250);
      return;
    }
    const samePosition = position === lastCastPosition;
    lastCastPosition = position;
    const changed = !sameFrameData(data, lastScreencastFrame);
    if (motion) {
      // Reuse the previous string for duplicate PNGs. The output path still
      // handles redraws and pending frames, without another full comparison.
      if (changed) {
        if (playback && data) trackPlayback();
        lastScreencastFrame = data;
      }
      // Show the frame, then ack: a slow terminal throttles Chrome
      if (data && !stopped) {
        lastFrameTime = frameTime;
        lastFrameSession = sessionId;
        if (mouseTraceFile) {
          // Chrome may timestamp frames with their expected display time.
          const offsetMs = Number.isFinite(metadata?.timestamp)
            ? Math.round(performance.timeOrigin + receivedAt - metadata.timestamp * 1000) : undefined;
          const intervalMs = lastCastAt === undefined ? undefined : receivedAt - lastCastAt;
          lastCastAt = receivedAt;
          traceMouse('cast-frame', { bytes: data.length, offsetMs, intervalMs });
        }
        // Captures still in flight show an older state
        modeGen++;
        const dropped = showFrame(lastScreencastFrame, position);
        if (adaptive && !surfaceFailed && changed) adapt(dropped === true, data.length);
      }
      client.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
      return;
    }
    client.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
    if (!changed && samePosition) {
      verifyPreview();
      return;
    }
    if (playback && data && changed) trackPlayback();
    if (motion) return;
    lastScreencastFrame = data;
    capture();
  }
  client.on('Page.screencastFrame', onScreencastFrame);

  // Keep the latest paint when all screencast slots are awaiting ACKs.
  // Older shells ignore sendLastFrame, so keep the quiet-stream checks.
  const detectOpts = {
    format: 'jpeg',
    quality: 30,
    maxWidth: Math.max(1, Math.round(width / SCREENCAST_SCALE)),
    maxHeight: Math.max(1, Math.round(height / SCREENCAST_SCALE)),
    everyNthFrame: SCREENCAST_NTH_FRAME,
    sendLastFrame: true,
  };
  const motionOpts = {
    format, ...(format === 'jpeg' ? { quality } : {}),
    maxWidth: MOTION_MAX_DIM, maxHeight: MOTION_MAX_DIM,
    everyNthFrame: 1,
    sendLastFrame: true,
  };
  try {
    await client.send('Page.startScreencast', motion ? motionOpts : detectOpts);
  } catch (err) {
    stopped = true;
    client.removeListener('Page.screencastFrame', onScreencastFrame);
    throw err;
  }

  // First frame: a capture, or in motion mode the stream's
  if (motion) {
    lastMotion = Date.now();
    motionTimer = setTimeout(checkMotion, MOTION_HOLD);
  } else capture();

  // Force capture (bypasses throttle, always uses captureScreenshot)
  async function forceCapture() {
    if (stopped || motion || paused()) return;
    if (suspended) {
      releaseAcks();
      await castSwitch;
      if (stopped || motion || paused()) return;
    } else if (heldAcks.length) releaseAcks();
    if (capturing) {
      forcePending = true;
      traceMouse('capture-pending');
      return;
    }
    return takeScreenshot('input');
  }

  function runPendingCapture() {
    if (stopped) return false;
    if (forcePending) {
      forcePending = false;
      changePending = false;
      void forceCapture();
      return true;
    }
    if (changePending) {
      changePending = false;
      void capture();
      return true;
    }
    return false;
  }

  function noteMotion(fromPlayback = false) {
    lastMotion = Date.now();
    if (stopped) return castSwitch;
    if (heldAcks.length && !paused()) releaseAcks();
    if (!motion) {
      cancelVerification();
      motion = true;
      lastScreencastFrame = null; // The next detection stream needs its own baseline.
      modeGen++; // captures in flight would land after newer stream frames
      clearTimeout(refineTimer);
      traceMouse('motion', { on: true });
      switchStream();
    }
    // Chrome can omit the last paint when input pauses a playing video.
    // Allow a second check if queued frames are still arriving at the first.
    if (!fromPlayback && rapidChanges >= 6 && lastMotion - lastChange <= 100) {
      clearTimeout(motionTimer);
      motionTimer = setTimeout(checkMotion, 250, 2);
    }
    motionTimer ??= setTimeout(checkMotion, MOTION_HOLD);
    // Settles once the motion stream runs (navigation waits for it)
    return castSwitch;
  }
  // Chrome refuses startScreencast while one runs, so stop first. Switches
  // are serialized; until the new stream is confirmed its frames are not
  // trusted (an old 1/4-size JPEG must never be shown as a motion frame).
  function switchStream() {
    clearTimeout(retryTimer);
    castSwitch = castSwitch.then(async () => {
      clearTimeout(retryTimer);
      const target = suspended ? 'suspended' : motion ? 'motion' : 'detect';
      const nextScale = scale;
      if (stopped || (castStream === target && (suspended || runningScale === nextScale))) return;
      const opts = !motion ? detectOpts : (surface || nextScale === 1) ? motionOpts : {
        ...motionOpts,
        maxWidth: Math.round(width * zoom * nextScale),
        maxHeight: Math.round(height * zoom * nextScale),
      };
      const wasSuspended = castStream === 'suspended';
      castStream = null;
      lastFrameTime = undefined;
      lastCastAt = undefined;
      if (!wasSuspended) {
        try {
          await client.send('Page.stopScreencast');
        } catch {
          // Leave the stream unknown so resume retries the stop.
          if (target === 'suspended') return;
        }
      }
      if (stopped) return;
      if (target === 'suspended') {
        castStream = target;
        return;
      }
      // Chrome rejects a start that lands while a navigation commits ("Not
      // attached to an active page"): retry, or no frames would come at all
      for (let i = 0; !stopped; i++) {
        try {
          if (surface && surfaceScale !== nextScale) {
            try {
              await resizeSurface(nextScale);
            } catch (error) {
              if (nextScale === 1) throw error;
              surfaceFailed = true;
              clearTimeout(restoreTimer);
              scale = 1;
              traceMouse('cast-scale-error', { message: error.message });
              switchStream();
              return;
            }
            if (stopped || nextScale !== scale) return;
          }
          await client.send('Page.startScreencast', opts);
          mismatches = 0;
          runningScale = nextScale;
          castStream = target;
          traceMouse('cast-stream', { target });
          return;
        } catch (err) {
          traceMouse('cast-start-error', { target, message: err.message });
          if (stopped || /connection closed|session closed|target closed|target crashed|session with given id not found/i.test(err.message)) return;
          if (i >= START_RETRIES) {
            retryTimer = setTimeout(switchStream, 500);
            return;
          }
          await new Promise(r => setTimeout(r, START_RETRY_MS));
        }
      }
    });
  }
  function checkMotion(pauseChecks = 0) {
    motionTimer = null;
    if (stopped || !motion) return;
    const now = Date.now();
    const idle = now - lastMotion;
    if (pauseChecks && idle >= 150 && now - lastChange >= 150 && !paused()) return redraw();
    if (pauseChecks > 1 && now - lastChange < 150 && !paused()) {
      motionTimer = setTimeout(checkMotion, 250, pauseChecks - 1);
      return;
    }
    if (idle < MOTION_HOLD) {
      motionTimer = setTimeout(checkMotion, MOTION_HOLD - idle);
      return;
    }
    redraw();
  }
  // A moved terminal pane also needs an exact frame while the page is idle.
  function redraw() {
    if (!motion) return forceCapture();
    clearTimeout(motionTimer);
    motionTimer = null;
    motion = false;
    clearTimeout(restoreTimer);
    scale = 1;
    ineffective = skipMiddle = false;
    drops = 0;
    lastScreencastFrame = null;
    rapidChanges = 0;
    modeGen++;
    traceMouse('motion', { on: false });
    switchStream();
    // Exact frame (screencast can be one row taller) and the normal pipeline,
    // once the detection stream runs (stream and capture never run together).
    // Its first frame is not skipped: a change painted after this capture
    // shows up only there.
    const gen = modeGen;
    void castSwitch.then(() => {
      if (stopped || motion || gen !== modeGen) return;
      if (capturing) forcePending = true;
      else void forceCapture();
    });
  }

  const stopMetrics = mouseTraceFile && process.env.CASTY_TRACE_PERFORMANCE === '1'
    ? tracePerformance(client) : null;
  function cleanup() {
    stopMetrics?.();
    stopped = true;
    clearTimeout(restoreTimer);
    clearTimeout(ackTimer);
    cancelVerification();
    clearTimeout(retryTimer);
    clearTimeout(motionTimer);
    forcePending = false;
    changePending = false;
    clearTimeout(throttleTimer);
    clearTimeout(refineTimer);
    client.removeListener('Page.screencastFrame', onScreencastFrame);
    return castSwitch.then(async () => {
      if (surfaceScale !== 1) await resizeSurface(1).catch(() => resizeSurface(1));
    });
  }

  return { forceCapture, redraw, noteMotion, cleanup, get motion() { return motion; } };
}

// Stop frame capture (cleanupFn from startScreencast return value)
export async function stopScreencast(client, cleanupFn) {
  try { await cleanupFn?.(); } catch { /* Still stop the stream if geometry restoration failed. */ }
  try {
    await client.send('Page.stopScreencast');
  } catch {
    // Ignore if already closed
  }
}
