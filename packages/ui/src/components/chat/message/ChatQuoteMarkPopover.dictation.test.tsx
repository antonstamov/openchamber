import { afterEach, beforeEach, expect, mock, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { DictationStatus, UseDictationOptions } from '@/hooks/useDictation';

const Passthrough = ({ children }: { children?: React.ReactNode }) => <>{children}</>;

const settings = { dictationEnabled: true };
let captured: UseDictationOptions | null = null;
let mockStatus: DictationStatus = 'idle';

mock.module('@/hooks/useDictation', () => ({
    useDictation: (options: UseDictationOptions) => {
        captured = options;
        return {
            status: mockStatus, error: null, errorReason: null, duration: 0, partialTranscript: '',
            subscribeLevel: () => () => {},
            startDictation: async () => {},
            confirmDictation: async () => null,
            cancelDictation: async () => {},
            getStatus: () => mockStatus,
            retryFailedDictation: async () => null,
            acceptPartialTranscript: () => {},
            discardFailedDictation: () => {},
        };
    },
}));
mock.module('@/lib/i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }));
mock.module('@/components/icon/Icon', () => ({ Icon: () => null }));
mock.module('@/components/ui/action-toolbar', () => ({ ButtonTooltip: Passthrough }));
mock.module('@/components/ui/row-tooltip', () => ({ HoverTooltip: Passthrough }));
mock.module('@/components/ui/tooltip', () => ({ Tooltip: Passthrough, TooltipTrigger: Passthrough, TooltipContent: () => null }));
mock.module('@/components/emoji/useEmojiPicker', () => ({ useEmojiPicker: () => null }));
mock.module('@/components/comments/useCommentEnterSubmit', () => ({
    useCommentEnterSubmit: () => ({ returnKeySends: false, preserveDeferredEnterShift: true, shouldSubmit: () => true }),
}));
mock.module('@/components/dictation/DictationWaveform', () => ({ DictationWaveform: () => null }));
mock.module('@/components/dictation/DictationStatusControls', () => ({ DictationStatusControls: () => null }));
mock.module('@/hooks/useDurationTicker', () => ({ useWaitingBlink: () => '' }));
mock.module('@/lib/desktop', () => ({ isVSCodeRuntime: () => false }));
mock.module('@/lib/dictation/use-dictation-audio-source', () => ({ isDictationCaptureSupported: () => true }));
mock.module('@/stores/useConfigStore', () => ({ useConfigStore: (select: (state: typeof settings) => unknown) => select(settings) }));

const { ChatQuoteMarkPopover } = await import('./ChatQuoteMarkPopover');

let browser: Window;
let root: Root;
let restoreGlobals: () => void;

const anchorRect = {
    top: 200, left: 100, right: 110, bottom: 210, width: 10, height: 10, x: 100, y: 200,
    toJSON: () => ({}),
} as never as DOMRect;

const renderEditing = async (comment = 'note', hooks: { onSave?: () => boolean; onEditingChange?: () => void } = {}) => {
    await act(async () => root.render(
        <ChatQuoteMarkPopover
            anchorRect={anchorRect}
            comment={comment}
            editing
            onEditingChange={hooks.onEditingChange ?? (() => undefined)}
            onSave={hooks.onSave ?? (() => true)}
            onRemove={() => undefined}
        />,
    ));
};

beforeEach(() => {
    browser = new Window();
    const globals = {
        window: browser,
        document: browser.document,
        navigator: browser.navigator,
        HTMLElement: browser.HTMLElement,
        Element: browser.Element,
        Node: browser.Node,
        MutationObserver: browser.MutationObserver,
        ResizeObserver: browser.ResizeObserver,
        requestAnimationFrame: browser.requestAnimationFrame.bind(browser),
        cancelAnimationFrame: browser.cancelAnimationFrame.bind(browser),
        getComputedStyle: browser.getComputedStyle.bind(browser),
        localStorage: browser.localStorage,
        IS_REACT_ACT_ENVIRONMENT: true,
    };
    const descriptors = Object.getOwnPropertyDescriptors(globalThis);
    Object.assign(globalThis, globals);
    restoreGlobals = () => {
        for (const key of Object.keys(globals)) {
            const descriptor = descriptors[key];
            if (descriptor) Object.defineProperty(globalThis, key, descriptor);
            else Reflect.deleteProperty(globalThis, key);
        }
    };
    captured = null;
    mockStatus = 'idle';
    settings.dictationEnabled = true;
    const host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
});

afterEach(async () => {
    await act(async () => root.unmount());
    browser.close();
    restoreGlobals();
});

test('quote-mark comment editing shows the dictation mic next to save', async () => {
    await renderEditing();
    expect(document.querySelector('button[aria-label="chat.dictation.start"]')).not.toBeNull();
    expect(document.querySelector('button[aria-label="chat.textSelection.comment.save"]')).not.toBeNull();
});

test('a dictated transcript lands in the edited quote-mark comment', async () => {
    await renderEditing('note');
    if (!captured?.onTranscript) throw new Error('dictation was not wired to the popover');
    await act(async () => { captured?.onTranscript?.('dictated'); });
    expect((document.querySelector('textarea') as HTMLTextAreaElement | null)?.value).toBe('note dictated');
});

test('a mid-text transcript lands at the caret, not at the end', async () => {
    await renderEditing('hello world');
    const area = browser.document.querySelector('textarea') as unknown as HTMLTextAreaElement | null;
    if (!area) throw new Error('comment field not mounted');
    area.setSelectionRange(5, 5);
    if (!captured?.onTranscript) throw new Error('dictation was not wired to the popover');
    await act(async () => { captured?.onTranscript?.('DICT'); });
    expect(area.value).toBe('hello DICT world');
    expect(area.selectionStart).toBe(10);
    expect(area.selectionEnd).toBe(10);
});

test('saving waits while dictation is live', async () => {
    let saved = 0;
    let closed = 0;
    await renderEditing('note', { onSave: () => { saved += 1; return true; }, onEditingChange: () => { closed += 1; } });
    mockStatus = 'recording';
    await renderEditing('note', { onSave: () => { saved += 1; return true; }, onEditingChange: () => { closed += 1; } });
    expect(document.querySelector('button[aria-label="chat.textSelection.comment.save"]')?.hasAttribute('disabled')).toBe(true);
    const area = browser.document.querySelector('textarea');
    if (!area) throw new Error('comment field not mounted');
    await act(async () => {
        area.dispatchEvent(new browser.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
        area.dispatchEvent(new browser.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    expect(saved).toBe(0);
    expect(closed).toBe(0);
    mockStatus = 'idle';
    await renderEditing('note', { onSave: () => { saved += 1; return true; }, onEditingChange: () => { closed += 1; } });
    await act(async () => {
        area.dispatchEvent(new browser.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    });
    expect(saved).toBe(1);
});

test('the mic stays hidden while dictation is disabled', async () => {
    settings.dictationEnabled = false;
    await renderEditing();
    expect(document.querySelector('button[aria-label="chat.dictation.start"]')).toBeNull();
    expect(document.querySelector('button[aria-label="chat.textSelection.comment.save"]')).not.toBeNull();
});
