import React from 'react';
import { createPortal } from 'react-dom';

import { useEmojiPicker } from '@/components/emoji/useEmojiPicker';
import { Icon } from '@/components/icon/Icon';
import { useCommentEnterSubmit } from '@/components/comments/useCommentEnterSubmit';
import { InlineDictationButton } from '@/components/dictation/InlineDictationButton';
import { withInlineInsertionBoundaries } from '@/components/chat/composer/text';
import type { DictationStatus } from '@/hooks/useDictation';
import { toast } from '@/components/ui';
import { HoverTooltip } from '@/components/ui/row-tooltip';
import { useI18n } from '@/lib/i18n';
import { isIMECompositionEvent } from '@/lib/ime';
import { cn } from '@/lib/utils';


const POPOVER_GAP_PX = 8;
const VIEWPORT_MARGIN_PX = 12;
const PLACE_BELOW_THRESHOLD_PX = 140;

const ACTION_CLASS = 'inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-[var(--interactive-hover)] hover:text-foreground';

export interface ChatQuoteMarkPopoverProps {
    ref?: React.Ref<HTMLDivElement>;
    anchorRect: DOMRect;
    comment: string;
    editing: boolean;
    onEditingChange: (editing: boolean) => void;
    onSave: (text: string) => boolean;
    onRemove: () => void;
    portalTarget?: HTMLElement | null;
}

export function ChatQuoteMarkPopover({
    ref,
    anchorRect,
    comment,
    editing,
    onEditingChange,
    onSave,
    onRemove,
    portalTarget,
}: ChatQuoteMarkPopoverProps) {
    const { t } = useI18n();
    const [draft, setDraft] = React.useState(comment);
    const inputRef = React.useRef<HTMLTextAreaElement>(null);
    const emojiPicker = useEmojiPicker(inputRef, editing);
    const commentKeys = useCommentEnterSubmit();

    const resizeInput = React.useCallback(() => {
        const element = inputRef.current;
        if (!element) return;
        element.style.height = 'auto';
        element.style.height = `${Math.min(element.scrollHeight, 120)}px`;
    }, []);

    // A dictated transcript lands as a state update: the caret is restored in
    // a layout effect on the committed value, not in a microtask that can run
    // before React commits and leave the caret at the end of the field.
    const pendingCaretRef = React.useRef<number | null>(null);
    React.useLayoutEffect(() => {
        const caret = pendingCaretRef.current;
        if (caret === null) return;
        pendingCaretRef.current = null;
        const element = inputRef.current;
        if (!element) return;
        element.focus();
        element.setSelectionRange(caret, caret);
        resizeInput();
    }, [draft, resizeInput]);

    // While dictation records or uploads, the field stays open: closing it
    // would unmount the session and lose the audio. The button hides itself
    // when dictation is disabled, so this only ever engages when supported.
    const [dictationBusy, setDictationBusy] = React.useState(false);
    const dictationBusyRef = React.useRef(false);
    const handleDictationStatus = React.useCallback((status: DictationStatus) => {
        const busy = status === 'recording' || status === 'uploading';
        dictationBusyRef.current = busy;
        setDictationBusy(busy);
    }, []);

    React.useEffect(() => {
        if (!editing) return;
        setDraft(comment);
        queueMicrotask(() => {
            const element = inputRef.current;
            if (!element) return;
            element.focus();
            element.setSelectionRange(element.value.length, element.value.length);
            resizeInput();
        });
        // oxlint-disable-next-line react-hooks/exhaustive-deps
    }, [editing]);

    const save = () => {
        // A live dictation session owns the field: saving now would unmount
        // the button mid-recording and drop the spoken audio with no toast.
        if (dictationBusyRef.current) return;
        if (!onSave(draft.trim())) {
            toast.error(t('inlineComment.toast.noRoom'));
            return;
        }
        onEditingChange(false);
    };

    const appendTranscript = (spoken: string) => {
        const trimmed = spoken.trim();
        if (!trimmed) return;
        const field = inputRef.current;
        const base = field?.value ?? draft;
        const from = field?.selectionStart ?? base.length;
        const to = field?.selectionEnd ?? from;
        const insert = withInlineInsertionBoundaries(trimmed, base.slice(0, from), base.slice(to));
        pendingCaretRef.current = from + insert.length;
        setDraft(`${base.slice(0, from)}${insert}${base.slice(to)}`);
    };

    const placeBelow = anchorRect.top < PLACE_BELOW_THRESHOLD_PX;
    const left = anchorRect.left + anchorRect.width / 2;
    const translateX = `clamp(${VIEWPORT_MARGIN_PX - left}px, -50%, calc(100vw - ${left + VIEWPORT_MARGIN_PX}px - 100%))`;

    return createPortal(
        <div
            ref={ref}
            className={cn(
                'app-region-no-drag fixed z-50 w-max max-w-[calc(100vw-24px)]',
                editing ? 'rounded-3xl' : 'rounded-2xl',
            )}
            style={{
                left,
                top: placeBelow ? anchorRect.bottom + POPOVER_GAP_PX : anchorRect.top - POPOVER_GAP_PX,
                transform: `translate(${translateX}, ${placeBelow ? '0' : '-100%'})`,
            }}
        >
            {editing ? (
                <div className="oc-glass-popover oc-glass-floating flex items-end gap-2 rounded-3xl py-1 ps-4 pe-1">
                    <textarea
                        ref={inputRef}
                        rows={1}
                        value={draft}
                        onChange={(event) => {
                            setDraft(event.target.value);
                            resizeInput();
                        }}
                        onKeyDown={(event) => {
                            if (isIMECompositionEvent(event)) return;
                            if (event.key === 'Enter' && commentKeys.shouldSubmit(event)) {
                                event.preventDefault();
                                save();
                            } else if (event.key === 'Escape') {
                                event.preventDefault();
                                if (!dictationBusyRef.current) onEditingChange(false);
                            }
                        }}
                        enterKeyHint={commentKeys.returnKeySends ? 'send' : undefined}
                        placeholder={t('chat.textSelection.comment.placeholder')}
                        className="min-w-0 w-64 max-w-[70vw] flex-1 resize-none bg-transparent py-1.5 text-sm leading-5 text-foreground outline-none placeholder:text-muted-foreground placeholder:opacity-60"
                        style={{ minHeight: 0, height: 'auto' }}
                    />
                    {emojiPicker}
                    <InlineDictationButton
                        onTranscript={appendTranscript}
                        onStatusChange={handleDictationStatus}
                        buttonClassName="mb-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:text-foreground focus-visible:outline-none"
                        iconClassName="h-4 w-4"
                    />
                    <HoverTooltip label={t('chat.textSelection.comment.save')}>
                        <button
                            type="button"
                            onClick={save}
                            disabled={dictationBusy}
                            className="mb-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--primary-base)] text-[var(--primary-foreground)] transition-opacity duration-150 hover:opacity-90 disabled:opacity-40"
                            aria-label={t('chat.textSelection.comment.save')}
                        >
                            <Icon name="check" className="h-4 w-4" />
                        </button>
                    </HoverTooltip>
                </div>
            ) : (
                <div className="oc-glass-popover oc-glass-floating flex max-w-[min(360px,80vw)] items-start gap-1 rounded-2xl py-1 ps-3 pe-1">
                    {comment ? (
                        <div className="min-w-0 flex-1 whitespace-pre-wrap break-words py-1 text-sm text-foreground">{comment}</div>
                    ) : null}
                    <div className={cn('flex shrink-0 items-center', !comment && '-ms-2')}>
                        <HoverTooltip label={t('chat.chatInput.contextPreview.edit')}>
                            <button
                                type="button"
                                className={ACTION_CLASS}
                                style={{ minHeight: 0, minWidth: 0 }}
                                onClick={() => onEditingChange(true)}
                                aria-label={t('chat.chatInput.contextPreview.edit')}
                            >
                                <Icon name="pencil" className="h-3.5 w-3.5" />
                            </button>
                        </HoverTooltip>
                        <HoverTooltip label={t('chat.chatInput.contextPreview.remove')}>
                            <button
                                type="button"
                                className={ACTION_CLASS}
                                style={{ minHeight: 0, minWidth: 0 }}
                                onClick={onRemove}
                                aria-label={t('chat.chatInput.contextPreview.remove')}
                            >
                                <Icon name="delete-bin" className="h-3.5 w-3.5" />
                            </button>
                        </HoverTooltip>
                    </div>
                </div>
            )}
        </div>,
        portalTarget ?? document.body,
    );
}
