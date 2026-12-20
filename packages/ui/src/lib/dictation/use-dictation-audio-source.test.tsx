import { afterEach, beforeEach, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const holdCalls: string[] = [];
// Capacitor reads this once, when it loads.
Object.assign(globalThis, {
    Capacitor: {
        PluginHeaders: [{ name: 'DictationHold', methods: [{ name: 'hold', rtype: 'promise' }, { name: 'release', rtype: 'promise' }] }],
        nativePromise: async (_plugin: string, method: string) => { holdCalls.push(method); },
    },
});

const { holdDictation } = await import('./dictationHold');
const { useDictationAudioSource } = await import('./use-dictation-audio-source');
type DictationAudioSource = import('./use-dictation-audio-source').DictationAudioSource;

const node = () => ({ connect: () => {}, disconnect: () => {} });

// Records what start() does synchronously, inside the click that called it.
const events: string[] = [];
// Where the end of the graph was connected.
const connections: string[] = [];
let closeResult: Promise<void> = Promise.resolve();

class FakeAudioContext {
    state = 'suspended';
    sampleRate = 48_000;
    destination = { ...node(), name: 'speaker' };
    constructor() {
        events.push('context');
    }
    resume() {
        events.push('resume');
        this.state = 'running';
        return Promise.resolve();
    }
    close() {
        events.push('close');
        return closeResult;
    }
    createMediaStreamSource() {
        return node();
    }
    createScriptProcessor() {
        events.push('processor');
        return { ...node(), onaudioprocess: null };
    }
    createGain() {
        return { ...node(), connect: (target: { name: string }) => connections.push(target.name), gain: { value: 1 } };
    }
    createMediaStreamDestination() {
        return { ...node(), name: 'stream' };
    }
}

let grantMicrophone: (() => void) | null = null;
let notifyPrompt: (() => void) | null = null;
const stoppedTracks: string[] = [];
const seenConstraints: unknown[] = [];

const waitForPrompt = (): Promise<void> => {
    if (grantMicrophone) return Promise.resolve();
    return new Promise<void>((resolve) => {
        notifyPrompt = resolve;
    });
};

const answerPrompt = (): void => {
    notifyPrompt?.();
    notifyPrompt = null;
    grantMicrophone?.();
};

const stream = () => {
    const tracks = [{ stop: () => stoppedTracks.push('track') }];
    return { getTracks: () => tracks, getAudioTracks: () => tracks };
};

let dom: Window;
let root: Root;
let audio: DictationAudioSource;

const Probe = () => {
    audio = useDictationAudioSource({ onPcmSegment: () => {} });
    return null;
};

const BuiltInProbe = () => {
    audio = useDictationAudioSource({ onPcmSegment: () => {}, microphoneSource: 'built-in' });
    return null;
};

beforeEach(async () => {
    events.length = 0;
    connections.length = 0;
    holdCalls.length = 0;
    stoppedTracks.length = 0;
    seenConstraints.length = 0;
    closeResult = Promise.resolve();
    grantMicrophone = null;
    notifyPrompt = null;
    dom = new Window();
    Object.assign(dom, { AudioContext: FakeAudioContext });
    Object.assign(globalThis, { window: dom, document: dom.document, IS_REACT_ACT_ENVIRONMENT: true });
    Object.defineProperty(globalThis.navigator, 'mediaDevices', {
        configurable: true,
        value: {
            getUserMedia: (constraints: unknown) => {
                events.push('getUserMedia');
                seenConstraints.push(constraints);
                return new Promise((resolve) => {
                    grantMicrophone = () => resolve(stream());
                    notifyPrompt?.();
                    notifyPrompt = null;
                });
            },
        },
    });
    const host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    await act(async () => root.render(<Probe />));
});

afterEach(async () => {
    await act(async () => root.unmount());
    await dom.happyDOM.close();
});

test('creates and resumes the audio context in the click, before the microphone answers', async () => {
    const started = audio.start();

    expect(events).toEqual(['context', 'resume', 'getUserMedia']);

    grantMicrophone?.();
    expect(await started).toBe(true);
    expect(events).toContain('processor');
    await audio.stop();
});

test('releases a microphone that is granted after the capture was stopped', async () => {
    const started = audio.start();
    await audio.stop();

    grantMicrophone?.();
    expect(await started).toBe(false);

    expect(stoppedTracks).toEqual(['track']);
    expect(events).not.toContain('processor');
});

test('stopping does not wait for the audio context to close', async () => {
    const started = audio.start();
    grantMicrophone?.();
    expect(await started).toBe(true);
    let finishClose!: () => void;
    closeResult = new Promise((resolve) => {
        finishClose = resolve;
    });

    // stop() runs while close() is still pending. A stop() that waits for
    // close can only settle after close does, so the order shows it.
    const order: string[] = [];
    const stopped = audio.stop().then(() => order.push('stopped'));
    const closed = closeResult.then(() => order.push('closed'));
    expect(events).toContain('close');
    finishClose();
    await Promise.all([stopped, closed]);

    expect(order).toEqual(['stopped', 'closed']);
    expect(stoppedTracks).toEqual(['track']);
});

test('passes the built-in device id to getUserMedia', async () => {    Object.defineProperty(globalThis.window, 'Capacitor', {
        configurable: true,
        value: { getPlatform: () => 'android', isNativePlatform: () => true },
    });
    Object.defineProperty(globalThis.navigator, 'mediaDevices', {
        configurable: true,
        value: {
            enumerateDevices: async () => [
                { deviceId: 'bt', kind: 'audioinput', label: 'Bluetooth Headset' },
                { deviceId: 'builtin', kind: 'audioinput', label: 'Built-in Microphone' },
            ],
            getUserMedia: (constraints: unknown) => {
                events.push('getUserMedia');
                seenConstraints.push(constraints);
                return new Promise((resolve) => {
                    grantMicrophone = () => resolve(stream());
                    notifyPrompt?.();
                    notifyPrompt = null;
                });
            },
        },
    });
    await act(async () => root.render(<BuiltInProbe />));

    const started = audio.start();
    await waitForPrompt();
    answerPrompt();
    expect(await started).toBe(true);
    expect(seenConstraints).toEqual([
        {
            audio: {
                channelCount: 1,
                noiseSuppression: true,
                echoCancellation: true,
                autoGainControl: true,
                deviceId: { exact: 'builtin' },
            },
        },
    ]);
    await audio.stop();
});

test('records with the default microphone when no device can be identified', async () => {
    await act(async () => root.render(<BuiltInProbe />));

    const started = audio.start();
    await waitForPrompt();
    answerPrompt();
    expect(await started).toBe(true);
    expect(seenConstraints).toEqual([
        {
            audio: {
                channelCount: 1,
                noiseSuppression: true,
                echoCancellation: true,
                autoGainControl: true,
            },
        },
    ]);
    await audio.stop();
});

test('holds an Android recording from the granted microphone until the last overlapping recording stops', async () => {
    Object.assign(window, { Capacitor: { getPlatform: () => 'android' } });
    const started = audio.start();
    expect(holdCalls).toEqual([]);
    grantMicrophone?.();
    await started;
    await Promise.resolve();
    expect(holdCalls).toEqual(['hold']);

    const releaseOther = holdDictation();
    await audio.stop();
    expect(holdCalls).toEqual(['hold']);
    releaseOther();
    await Promise.resolve();
    expect(holdCalls).toEqual(['hold', 'release']);
});

test('an iPhone recording never reaches the speaker, so leaving the app does not interrupt its context', async () => {
    Object.assign(window, { Capacitor: { getPlatform: () => 'ios' } });
    const started = audio.start();
    grantMicrophone?.();
    await started;
    expect(connections).toEqual(['stream']);
    await audio.stop();
});
