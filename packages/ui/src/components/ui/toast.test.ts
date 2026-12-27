import { afterEach, expect, test } from 'bun:test';
import { toast as sonnerToast } from 'sonner';
import { useI18nStore } from '@/lib/i18n/store';
import { dict as russian } from '@/lib/i18n/messages/ru';
import { toast } from './toast';

const initial = useI18nStore.getState();
afterEach(() => useI18nStore.setState(initial, true));

test('the copy action of an error or a warning speaks the interface language', () => {
  useI18nStore.setState({ dictionary: russian });
  toast.error('Broken');
  toast.warning('Careful');
  const labels = sonnerToast.getHistory().map((entry) => (
    'action' in entry && entry.action && typeof entry.action === 'object' && 'label' in entry.action ? entry.action.label : null
  ));
  expect(labels).toEqual(['Копировать', 'Копировать']);
});
