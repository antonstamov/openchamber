import React from 'react';
import { SettingsCheckboxRow } from '@/components/sections/shared/SettingsSection';
import { useI18n } from '@/lib/i18n';
import { useUIStore } from '@/stores/useUIStore';

export const SessionDoneHintField: React.FC = () => {
  const { t } = useI18n();
  const doneHintEnabled = useUIStore((state) => state.sessionWorkDoneHintEnabled);
  const setDoneHintEnabled = useUIStore((state) => state.setSessionWorkDoneHintEnabled);

  return (
    <SettingsCheckboxRow
      checked={doneHintEnabled}
      onChange={setDoneHintEnabled}
      label={t('settings.openchamber.sessionWork.field.composerDoneHint')}
      ariaLabel={t('settings.openchamber.sessionWork.field.composerDoneHint')}
      info={t('settings.openchamber.sessionWork.field.composerDoneHintInfo')}
      settingsItem="chat.composer-done-hint"
    />
  );
};
