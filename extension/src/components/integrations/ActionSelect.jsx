import React from 'react';
import { describeInputs } from './actionInputs';

/** Chooses one of the integration actions and says what it sends. */
const ActionSelect = ({ id, value, onChange, actions, problem, noneLabel, filter, disabled = false, className = 'input-field', label, t }) => {
  const choices = (actions || []).filter((action) => !filter || filter(action) || action.id === value);
  const chosen = choices.find((action) => action.id === value);
  const missing = Boolean(value) && actions !== null && !chosen;

  return (
    <div>
      <select id={id} aria-label={label} value={value || ''} onChange={(event) => onChange(event.target.value)} disabled={disabled} className={className}>
        <option value="">{noneLabel || t('cnChooseAction')}</option>
        {value && !chosen && <option value={value}>{missing ? t('fpUnknownAction') : t('loading')}</option>}
        {choices.map((action) => (
          <option key={action.id} value={action.id}>
            {action.scope === 'team' ? t('cnTeamActionName', { name: action.name }) : action.name}
          </option>
        ))}
      </select>
      {problem && <p role="alert" className="mt-1.5 text-xs text-[#B42318] dark:text-red-400">{problem}</p>}
      {missing && !problem && <p className="mt-1.5 text-xs text-[#B42318] dark:text-red-400">{t('cnActionMissing')}</p>}
      {chosen && (
        <p className="mt-1.5 text-xs text-gray-500 dark:text-gray-400">
          {chosen.inputs?.length ? t('cnSends', { fields: describeInputs(chosen.inputs, t) }) : t('cnSendsNothing')}
        </p>
      )}
      {!problem && actions && choices.length === 0 && (
        <p className="mt-1.5 text-xs text-gray-500 dark:text-gray-400">{t('cnNoActionsYet')}</p>
      )}
    </div>
  );
};

export default ActionSelect;
